#!/usr/bin/env python3
"""The app table: every app id names a frontend surface, and the backend area that implements it.

`docs/developer/packages-layout.md` states the rule — an area is named after the app it serves — but a
doc cannot notice a rename. This script is that rule as a table, and it fails when one side moves
without the other. It is what would have caught `evaluation/` vs `evaluations/`, `jobs/` vs `job-runs/`,
`wikis/` vs `wiki-spaces/` and `datasets/` vs `catalog/` — four apps whose id, page directory and
service directory were three different spellings.

It checks three things, in the order they were wrong:

1. **Both sides exist.** An app with no `pages/` directory or no service area is a half-done rename.
2. **Nothing is unclaimed.** A directory on either side that no app names must be listed here as
   shared; an unclaimed one is a surface or an area that nobody owns.
3. **The names agree.** App id, page directory and service directory are the same string.

Called from `backend/check.sh` and `frontend/scripts/check-app-modules.sh`, so a change confined to
either tree still runs it.
"""
from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
APP_MODULES = ROOT / 'frontend' / 'src' / 'config' / 'appModules.ts'
PAGES = ROOT / 'frontend' / 'src' / 'pages'
SERVICES = ROOT / 'backend' / 'app' / 'services'

#: app id → the backend areas behind it. An area is listed here when it implements the app, or when it
#: backs one of the app's tabs and is itself shared (Job runs reads `schedules/` for its Schedules tab).
#: An empty list means the app is served from `backend/app/api/` with no service area of its own — a
#: fact worth stating rather than an empty cell.
APP_AREAS: dict[str, list[str]] = {
    'catalog': ['catalog'],
    'data-insights': ['data_insights'],
    # Project workspaces plus the two runtimes they compose; all three are shared with other surfaces.
    'agents': ['agent', 'deep_agents', 'projects'],
    'workforce': ['workforce'],
    'documents': ['documents'],
    'articles': ['articles'],
    'wiki-spaces': ['wiki_spaces'],
    'knowledge-bases': ['knowledge_bases'],
    'media': ['media'],
    'glossaries': ['glossaries'],
    'ontology-manager': ['ontology_manager'],
    'object-explorer': ['object_explorer'],
    'ontology-rules': ['ontology_rules'],
    'function-editor': ['function_editor'],
    'domain-services': ['domain_services'],
    'chamber': ['chamber'],
    'evaluations': ['evaluations'],
    'knowledge-map': ['knowledge_map'],
    'knowledge-extractor': ['knowledge_extractor'],
    'connectors': ['connectors'],
    'models': ['models'],
    # Job runs read the queue itself (`app/jobs/`, `api/jobs.py`); the **Schedules** tab under
    # `/job-runs/schedules` reads `schedules/`, which Connectors and Projects also write to.
    'job-runs': ['schedules'],
    # `api/pipelines.py` owns the table and its three queries; there is no services/pipelines to name.
    'pipelines': [],
}

#: Areas several surfaces import, so naming one of them after a single app would be false. An area
#: belongs here because it is shared, never merely because it is new:
#:
#: - `agent` — the conversational runtime, used by Object Explorer, Knowledge Map, Knowledge Bases and Projects
#: - `deep_agents` — the sandboxed runtime Projects run on
#: - `schedules` — triggers read by Connectors, Projects and the Schedules tab
#: - `projects` — the agent workspace record, read by its own routes and by `deep_agents`
#: - `channels` — the content tree, browsed by Documents, Articles and Media
#: - `comments`, `identity`, `kubernetes`, `platform` — no product claims them
SHARED_AREAS = {
    'agent',
    'channels',
    'comments',
    'deep_agents',
    'identity',
    'kubernetes',
    'platform',
    'projects',
    'schedules',
}

#: `pages/` directories that are not a suite app: the shared layer, the console shell, operator pages
#: and the sign-in surface.
SHARED_PAGES = {'shared', 'console', 'operations', 'auth'}


def app_ids() -> list[str]:
    return re.findall(r"^\s*id: '([\w-]+)',", APP_MODULES.read_text(), re.M)


def dirs(path: Path) -> set[str]:
    return {p.name for p in path.iterdir() if p.is_dir() and not p.name.startswith('__')}


def main() -> int:
    if not APP_MODULES.is_file():
        print(f'check-area-names: {APP_MODULES} is missing', file=sys.stderr)
        return 1

    ids = app_ids()
    pages = dirs(PAGES)
    areas = dirs(SERVICES)
    problems: list[str] = []

    for extra in sorted(set(APP_AREAS) - set(ids)):
        problems.append(f"the app table names '{extra}', which appModules.ts does not define")
    for missing in sorted(set(ids) - set(APP_AREAS)):
        problems.append(f"app '{missing}' is missing from the app table in this script")

    for app in sorted(set(ids) & set(APP_AREAS)):
        if app not in pages:
            problems.append(f"app '{app}': frontend/src/pages/{app}/ does not exist")
        for area in APP_AREAS[app]:
            if area not in areas:
                problems.append(f"app '{app}': backend/app/services/{area}/ does not exist")
            elif area not in SHARED_AREAS and area.replace('_', '-') not in set(ids):
                problems.append(f"app '{app}': services/{area}/ is not named after any app")

    for stray in sorted(pages - set(ids) - SHARED_PAGES):
        problems.append(f'pages/{stray}/ is neither an app id nor a shared page')

    claimed = {a for v in APP_AREAS.values() for a in v}
    for stray in sorted(areas - claimed - SHARED_AREAS):
        problems.append(f'services/{stray}/ is claimed by no app and is not listed as shared')

    for problem in problems:
        print(f'  {problem}', file=sys.stderr)
    if problems:
        print(f'check-area-names: {len(problems)} mismatch(es) between appModules.ts, pages/ and services/.',
              file=sys.stderr)
        return 1

    print(f'check-area-names: OK ({len(ids)} apps, {len(areas)} areas)')
    return 0


if __name__ == '__main__':
    sys.exit(main())
