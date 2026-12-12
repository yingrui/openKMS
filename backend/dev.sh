#!/usr/bin/env bash
# Backend dev server - activates venv, ensures pgvector, runs migrations, starts uvicorn
set -e
cd "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# Load .env for database config
if [[ -f .env ]]; then
  set -a
  source .env
  set +a
fi

# Allow default secret key in local development
export OPENKMS_DEBUG="${OPENKMS_DEBUG:-true}"

if [[ -d .venv ]]; then
  source .venv/bin/activate
fi

# Install embedded-agent deps (langchain) if missing. Some venvs have no pip (uv/conda); try uv, then
# ensurepip, then python -m pip. Use `python -m uvicorn` below so the same interpreter gets the packages.
openkms_install_agent_deps() {
  local -a pkgs=(-e . "langchain-core>=0.3" "langchain-openai>=0.2")
  if command -v uv &>/dev/null; then
    echo "openKMS: installing agent deps (uv pip; venv has no stdlib pip)..." >&2
    uv pip install "${pkgs[@]}"
  elif python -m pip --version &>/dev/null; then
    echo "openKMS: installing agent deps (python -m pip)..." >&2
    python -m pip install "${pkgs[@]}"
  else
    echo "openKMS: venv has no pip; running: python -m ensurepip" >&2
    python -m ensurepip --upgrade
    python -m pip install "${pkgs[@]}"
  fi
}

if ! python -c "import langchain_core" 2>/dev/null; then
  # set -e: failure of uv/pip/ensurepip exits the script; show recovery hints if the user runs set +e
  openkms_install_agent_deps
  python -c "import langchain_core" || {
    echo "openKMS: import langchain_core still fails. In backend: uv pip install -e . 'langchain-core>=0.3' 'langchain-openai>=0.2'" >&2
    echo "  or: python -m ensurepip  then: python -m pip install -e . 'langchain-core>=0.3' 'langchain-openai>=0.2'" >&2
    exit 1
  }
fi

# pgvector: sole dev entrypoint for CREATE EXTENSION IF NOT EXISTS vector (app does not run DDL)
if [[ ! -f scripts/ensure_pgvector.py ]]; then
  echo "openKMS: missing scripts/ensure_pgvector.py" >&2
  exit 1
fi
# The database may live behind a tunnel instead of a local server: on this setup `localhost:5432` is a
# `kubectl port-forward`, and a forward dies when its pod is replaced. Say so before the traceback does — the error
# otherwise reads like a broken database.
if ! nc -z "${OPENKMS_DATABASE_HOST:-localhost}" "${OPENKMS_DATABASE_PORT:-5432}" 2>/dev/null; then
  echo "openKMS: ${OPENKMS_DATABASE_HOST:-localhost}:${OPENKMS_DATABASE_PORT:-5432} is not listening." >&2
  echo "        If the database runs in the cluster: kubectl -n mlops-hub port-forward svc/postgres-service 5432:5432 &" >&2
  # Stop here: the next step opens a connection, and its traceback would bury the sentence above.
  exit 1
fi
python scripts/ensure_pgvector.py

# Schema: Alembic only (app does not create tables on startup)
if command -v alembic &>/dev/null; then
  alembic upgrade head
else
  echo "openKMS: alembic not on PATH; run: cd backend && alembic upgrade head" >&2
  exit 1
fi

# Reload on save. `--reload-dir app` keeps `.venv`, `data/` and agent-written project files from triggering restarts.
# `OPENKMS_DEV_RELOAD=0` runs without a reloader, as production does. See docs/developer/setup.md for the reloader's
# one known failure mode (a child that dies before accepting leaves the port open but unanswered).
if [[ "${OPENKMS_DEV_RELOAD:-1}" == "0" ]]; then
  exec python -m uvicorn app.main:app --port 8102
fi
exec python -m uvicorn app.main:app --reload --reload-dir app --port 8102
