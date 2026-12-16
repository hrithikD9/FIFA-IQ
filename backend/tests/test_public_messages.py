"""Error messages users see never carry setup instructions (SQL files, env vars, keys).

The technical cause belongs in the server log. Admin-only endpoints (routers/admin.py)
may name the SQL file to run, since only admins see them.
"""

import ast
import re
from pathlib import Path

APP = Path(__file__).resolve().parents[1] / "app"
ADMIN_ONLY = {APP / "routers" / "admin.py"}
DEVELOPER_HINT = re.compile(r"\.sql|supabase|run backend|_KEY|api key|env var|\.env|not configured|set up on", re.I)


def _user_facing_strings(tree: ast.AST) -> list[str]:
    """`detail=...` arguments, `public_message = ...` and `_UNAVAILABLE...` constants."""
    found = []
    for node in ast.walk(tree):
        values: list[ast.AST] = []
        if isinstance(node, ast.keyword) and node.arg == "detail":
            values.append(node.value)
        elif isinstance(node, (ast.Assign, ast.AnnAssign)):
            targets = node.targets if isinstance(node, ast.Assign) else [node.target]
            names = [t.id if isinstance(t, ast.Name) else getattr(t, "attr", "") for t in targets]
            if any(n == "public_message" or "UNAVAILABLE" in n for n in names) and node.value is not None:
                values.append(node.value)
        for value in values:
            found += [n.value for n in ast.walk(value) if isinstance(n, ast.Constant) and isinstance(n.value, str)]
    return found


def test_user_facing_errors_have_no_developer_instructions():
    offenders = []
    for path in APP.rglob("*.py"):
        if path in ADMIN_ONLY:
            continue
        for text in _user_facing_strings(ast.parse(path.read_text())):
            if DEVELOPER_HINT.search(text):
                offenders.append(f"{path.relative_to(APP)}: {text}")
    assert offenders == []


def test_the_check_finds_a_setup_hint():
    tree = ast.parse('raise HTTPException(503, detail="Run backend/supabase_league.sql in Supabase.")')
    assert any(DEVELOPER_HINT.search(t) for t in _user_facing_strings(tree))
