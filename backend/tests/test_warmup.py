import asyncio

from app.services.api_cache import ApiCache
from app.services.football import FootballService
from app.services.providers import ProviderRateLimited
from app.services.warmup import WARM_STANDINGS, WarmupResult, run_warmup_once
from tests.test_football_api import FD_RESPONSES, TSDB_RESPONSES, FakeProvider


def make_service(responses):
    return FootballService(
        cache=ApiCache(),
        fd=FakeProvider("football-data.org", responses),
        tsdb=FakeProvider("thesportsdb", dict(TSDB_RESPONSES)),
    )


def test_warmup_fetches_core_data_and_survives_failures():
    responses = {
        **FD_RESPONSES,
        "competitions": {"competitions": []},
        "competitions/PD/standings": {"standings": []},
        "competitions/PL/standings": ProviderRateLimited(),
    }
    svc = make_service(responses)
    result = asyncio.run(run_warmup_once(svc, spacing_seconds=0))

    paths = [path for path, _ in svc.fd.calls]
    assert "competitions" in paths and "matches" in paths and "teams/81" in paths
    assert all(f"competitions/{c}/standings" in paths for c in WARM_STANDINGS)
    # PL rate-limited, BL1/SA/FL1 missing from the fake -> skipped, not crashed
    assert result.skipped == 4
    assert result.status() == ("degraded", "4 of 12 steps skipped (provider unavailable, rate limit)")


def test_second_warmup_is_served_from_cache():
    responses = {**FD_RESPONSES, "competitions": {"competitions": []}}
    for code in WARM_STANDINGS:
        responses[f"competitions/{code}/standings"] = {"standings": []}
    svc = make_service(responses)
    assert asyncio.run(run_warmup_once(svc, spacing_seconds=0)).status() == ("ok", "All 12 steps succeeded")
    first = len(svc.fd.calls)
    asyncio.run(run_warmup_once(svc, spacing_seconds=0))
    assert len(svc.fd.calls) == first


def test_warmup_with_every_step_skipped_is_failed():
    result = WarmupResult(total=3, reasons=["rate limit"] * 3)
    assert result.status() == ("failed", "3 of 3 steps skipped (rate limit)")
