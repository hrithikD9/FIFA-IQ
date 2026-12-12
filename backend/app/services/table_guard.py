"""Decides when to skip an optional Supabase table after an error.

A missing table (migration not run) is skipped for good. Any other error (timeout,
network, Supabase restart) pauses use of the table for a cool-down, then it is
tried again, so a short outage doesn't switch caching or logging off until restart.
"""

from __future__ import annotations

import logging
from time import monotonic

logger = logging.getLogger(__name__)

# Postgres "undefined_table" and PostgREST "table not in the schema cache".
MISSING_TABLE_CODES = {"42P01", "PGRST205"}
COOL_DOWN_SECONDS = 300


class TableGuard:
    def __init__(self, table: str, migration: str) -> None:
        self.table = table
        self.migration = migration
        self.missing = False
        self._paused_until = 0.0

    @property
    def available(self) -> bool:
        return not self.missing and monotonic() >= self._paused_until

    def failed(self, exc: Exception) -> None:
        if getattr(exc, "code", None) in MISSING_TABLE_CODES:
            if not self.missing:
                logger.warning("%s table is missing (%s); skipping it. Run %s to enable it.", self.table, exc, self.migration)
            self.missing = True
            return
        logger.warning("%s table unavailable (%s); trying again in %d minutes.", self.table, exc, COOL_DOWN_SECONDS // 60)
        self._paused_until = monotonic() + COOL_DOWN_SECONDS
