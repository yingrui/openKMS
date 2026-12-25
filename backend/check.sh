#!/usr/bin/env bash
# Every backend gate in one command — run it from backend/ (or the CI job does).
#
# It exists so the workflow is a *script*, not prose in a guide: `uv run` guarantees the
# project venv (a system Python is missing the optional deps, which shows up as a wall of
# collection errors unrelated to your change), and the noqa watch enforces "fix it, don't
# silence it".
set -euo pipefail
cd "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# The noqa watch greps with ripgrep. Without it the loop reads nothing and the gate passes
# silently — so say so and stop, instead of printing "rg: command not found" mid-run.
command -v rg >/dev/null || {
  echo "check-backend: ripgrep (rg) is required (brew install ripgrep / apt-get install ripgrep)" >&2
  exit 1
}

# CI installs `--extra test`; this script never did, so it depended on whatever the venv happened to contain. A plain
# `uv sync` (no extras) removes pytest-asyncio, and the gate then fails with a collection error that has nothing to do
# with the change — which is how "it passed 30 minutes ago" turns into an afternoon.
uv sync --extra test --quiet

status=0

echo "→ ruff"
uv run ruff check app tests || status=1

echo "→ no suppressions"
# A `# noqa` is a claim that the rule is wrong; that should be a review decision, not a
# drive-by. The allowlist is exactly one module: `app/services/platform/boundaries.py` owns the single
# blanket `except Exception`-by-design (see its docstring) that SSE streams, health probes and
# worker tasks route through, so every other module names the failures it expects.
NOQA_ALLOW='app/services/platform/boundaries.py'
while IFS= read -r hit; do
  [ -z "$hit" ] && continue
  file="${hit%%:*}"
  if ! grep -qxF "$file" <<<"$NOQA_ALLOW"; then
    echo "check-backend: $hit silences a rule with noqa; fix the finding instead" >&2
    status=1
  fi
done < <(rg -n --no-heading '#\s*noqa' app tests --glob '*.py' || true)

echo "→ api doc routes"
# The reference must not describe a route the app lacks (always a failure), and may not fall further
# behind than scripts/api-doc-baseline.txt allows (a ratchet that only shrinks).
uv run python scripts/check_api_doc.py || status=1

echo "→ import cycles (ratchet)"
uv run python scripts/check_import_cycles.py || status=1

echo "→ shadowing imports"
# A local `import x` makes `x` local for the whole function: a use above that line is an
# UnboundLocalError. The parse rules are pinned by --self-test.
uv run python scripts/check_shadowing_imports.py --self-test || status=1
uv run python scripts/check_shadowing_imports.py || status=1

echo "→ doc paths"
# A path in the docs that no longer exists reads fine and links fine; only a machine notices.
uv run python scripts/check_doc_paths.py || status=1

echo "→ module paths"
# pytest never imports scheduler.py, worker.py or a migration — this does.
uv run python scripts/check_module_paths.py || status=1

echo "→ area names"
# One table for app id → pages/ directory → services/ area. A rename on either side that leaves the
# other behind fails here; the same script also runs from the frontend gate, because a change confined
# to one tree would otherwise never run it.
uv run python scripts/check_area_names.py || status=1

echo "→ migration drift"
# The migration is only trustworthy if the models and the migrated database agree; twice this repo shipped a
# hand-written create_table whose nullability did not match the model. `alembic check` answers it, the script adds
# which of the two reasons it failed (database behind, or a change with no migration).
uv run python scripts/check_migration_drift.py || status=1

echo "→ pytest"
uv run pytest -q || status=1

if [ "$status" -eq 0 ]; then
  echo "check-backend: OK"
fi
exit "$status"
