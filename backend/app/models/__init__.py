"""SQLAlchemy models.

Importing this package imports every module below it, so `import app.models` puts every table on
`Base.metadata` — which is exactly what Alembic's autogenerate has to see.

That used to be two hand-kept lists instead: `__init__` imported 21 of the 79 modules and
`alembic/env.py` listed 78 of them by name. A new model file that nobody remembered to add to the
env.py list was invisible to autogenerate, so the next migration proposed dropping its table — the
pitfall recorded in `AGENTS.md`. Adding a file is now the whole registration step.

Nothing imports names from this package (`from app.models import Document` is used by Agent Project
workspaces, which have their own tree under `data/`); callers import the module. So the loop is all
this package has to do.
"""

import importlib
import pkgutil

for _module in pkgutil.iter_modules(__path__):
    importlib.import_module(f"{__name__}.{_module.name}")
