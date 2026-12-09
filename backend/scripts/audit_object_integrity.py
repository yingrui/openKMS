"""Objects the graph holds that no list will ever show properly.

Three defects that pass every other check, because each is a *node that exists*:

- **no display value** — the row reads as an empty name in the table, the rail and the object panel;
- **only its identity** — a node indexed before its properties were declared, or a stale leftover from an older index
  path. `prune` keeps it (its key is real), so nothing ever complains;
- **a display value shared by several objects** — three plans called 合理率拉平（推荐）· 2026-W46 are indistinguishable
  in every list, and the honest place to say so is here rather than in the UI.

Read-only. **Exit code 1 when anything is found**, so a scheduled run notices instead of printing into a log.

    cd backend && uv run python scripts/audit_object_integrity.py [--type ApiName]
"""

from __future__ import annotations

import argparse
import asyncio
import sys

from sqlalchemy import select

from app.database import async_session_maker
from app.models.object_type import ObjectType
from app.services.ontology_manager.object_neo4j_store import (
    get_first_neo4j_datasource,
    object_label,
    resolve_id_properties,
    run_with_neo4j_driver,
)


def _counts_query(label: str, key_props: list[str], display: str | None) -> str:
    """One round trip per type: the three counts, and the worst duplicate."""
    key_test = " AND ".join(f"n.`{name}` IS NOT NULL" for name in key_props) or "true"
    parts = [
        f"MATCH (n:{label}) WITH count(n) AS total",
        "CALL () { MATCH (n:%s) WHERE size(keys(n)) <= %d AND %s RETURN count(n) AS shells }"
        % (label, len(key_props), key_test),
    ]
    if display:
        parts.append(
            "CALL () { MATCH (n:%s) WHERE n.`%s` IS NULL RETURN count(n) AS unnamed }" % (label, display)
        )
        parts.append(
            "CALL () { MATCH (n:%s) WITH n.`%s` AS v, count(*) AS c WHERE c > 1 "
            "RETURN count(v) AS duplicate_names, coalesce(max(c), 0) AS worst_duplicate }"
            % (label, display)
        )
    else:
        parts.append("CALL () { RETURN 0 AS unnamed }")
        parts.append("CALL () { RETURN 0 AS duplicate_names, 0 AS worst_duplicate }")
    parts.append(
        "RETURN total, shells, unnamed, duplicate_names, worst_duplicate"
    )
    return "\n".join(parts)


async def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--type", help="Only this object type's api_name")
    args = parser.parse_args()

    async with async_session_maker() as db:
        types = (await db.execute(select(ObjectType).order_by(ObjectType.name))).scalars().all()
        if args.type:
            types = [t for t in types if t.api_name == args.type]
        ds = await get_first_neo4j_datasource(db)
        if ds is None:
            print("No Neo4j data source is configured; nothing to audit.")
            return 0
        rows: list[tuple[ObjectType, dict]] = []
        for obj_type in types:
            label = object_label(obj_type)
            cypher = _counts_query(
                label, resolve_id_properties(obj_type), obj_type.display_property
            )

            def query(driver, cypher=cypher):
                with driver.session() as session:
                    record = session.run(cypher).single()
                    return dict(record) if record else {}

            try:
                counts = await run_with_neo4j_driver(ds, query)
            except Exception as exc:  # noqa: BLE001 - an unreachable type is reported, not fatal
                print(f"{obj_type.name}: could not read ({exc})")
                continue
            rows.append((obj_type, counts))

    problems = 0
    print(f"{'type':28} {'nodes':>7} {'unnamed':>8} {'shells':>7} {'dupValues':>10} {'worstDup':>9}")
    for obj_type, counts in rows:
        total = int(counts.get("total") or 0)
        shells = int(counts.get("shells") or 0)
        unnamed = int(counts.get("unnamed") or 0)
        dup = int(counts.get("duplicate_names") or 0)
        worst = int(counts.get("worst_duplicate") or 0)
        bad = shells or unnamed or dup
        if not bad and not total:
            continue
        problems += 1 if bad else 0
        print(
            f"{obj_type.name:28} {total:7} {unnamed:8} {shells:7} {dup:10} {worst:9}"
            + ("   <-- needs attention" if bad else "")
        )

    if problems:
        print(
            f"\n{problems} type(s) hold objects a list cannot show properly. A node with only its identity is re-filled "
            "by re-indexing the type; a missing display value is a data problem upstream; duplicate display values are "
            "a model problem (two objects, one name)."
        )
        return 1
    print("\nNo object integrity problems found.")
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
