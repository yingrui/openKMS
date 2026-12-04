#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
export PYTHONPATH="${PWD}:${PYTHONPATH:-}"
# Run through uv so the script uses this service's own `.venv`: anaconda's `uvicorn` used to be first on PATH, and a bare
# `uvicorn` now either does not exist or belongs to whatever python happens to be active.
exec uv run uvicorn ofs.main:app --host 0.0.0.0 --port "${OPENKMS_ONTOLOGY_FUNCTION_SERVICE_PORT:-8105}" --reload
