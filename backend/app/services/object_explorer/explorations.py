"""Saved explorations: normalising what goes in, and choosing the layout that comes out.

The API accepts conditions in the same vocabulary the URL uses (`prop:op:value`, `@link/prop:op:value`), so a
saved exploration is a URL in a row. Anything the object-set reader cannot parse is refused here rather than
stored and discovered later as an empty result.
"""

from __future__ import annotations

from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.exploration import VISIBILITIES, ExplorationLayout
from app.services.ontology_manager.object_query import METRICS, OPS, QueryError, parse_filter

#: What a layout can carry. `perspective` decides which view an exploration opens on; `compare` is the baseline the
#: charts are measured against (`all`, or a saved exploration's id) — a comparison view saved without it is a
#: different view.
LAYOUT_KEYS = (
    "charts",
    "columns",
    "widths",
    "frozen",
    "wrap",
    "tables",
    "sorts",
    "perspective",
    "compare",
)
PERSPECTIVES = ("explore", "results")


class ExplorationError(ValueError):
    """The exploration is not storable as written; surfaced as HTTP 400."""


def validate_filters(raw: list[str] | list[dict] | None) -> list[dict]:
    """Conditions as dicts. Strings use the URL grammar; dicts are already `{prop, op, value, via?}`."""
    out: list[dict] = []
    for entry in raw or []:
        if isinstance(entry, str):
            try:
                parsed = parse_filter(entry)
            except QueryError as exc:
                raise ExplorationError(str(exc)) from exc
            out.append(
                {
                    "prop": parsed.prop,
                    "op": parsed.op,
                    "value": parsed.value,
                    **({"via": parsed.via} if parsed.via else {}),
                }
            )
            continue
        if not isinstance(entry, dict):
            raise ExplorationError("a condition is a string like `cycle:eq:2026-W46` or an object")
        prop = str(entry.get("prop") or "").strip()
        op = str(entry.get("op") or "").strip()
        if not prop:
            raise ExplorationError("a condition needs `prop`")
        if op not in OPS:
            raise ExplorationError(f"`{op or '?'}` is not one of: {', '.join(OPS)}")
        item: dict[str, Any] = {"prop": prop, "op": op, "value": entry.get("value")}
        if entry.get("via"):
            item["via"] = str(entry["via"])
        out.append(item)
    return out


#: One list, shared with the query builder: two lists of metrics drift, and a chart saved with a metric the reader
#: no longer accepts cannot be opened.
CHART_METRICS = METRICS
#: How a chart is drawn, and how its values are ordered. Stored, because a saved pie that reopens as bars is not the
#: exploration the reader saved — the same rule as the metric and the split.
CHART_KINDS = ("bars", "pie", "stat", "table")
CHART_ORDERS = ("count-desc", "count-asc", "value-asc", "value-desc")


def _normalize_chart(entry: Any) -> dict:
    """A chart is a property, and optionally what is measured in it and what it is split by.

    `{prop}` alone is a count per value; `{prop, metric: avg, measure: x}` is "how much, on average"; `{prop, split:
    y}` is a cross-tab. Anything else is refused rather than stored and ignored.
    """
    if not isinstance(entry, dict):
        return {"prop": str(entry)}
    prop = str(entry.get("prop") or "").strip()
    if not prop:
        raise ExplorationError("a chart needs a `prop`")
    out: dict[str, Any] = {"prop": prop}
    metric = entry.get("metric")
    if metric is not None:
        if metric not in CHART_METRICS:
            raise ExplorationError(f"chart metric must be one of: {', '.join(CHART_METRICS)}")
        out["metric"] = metric
    for key in ("measure", "split"):
        value = entry.get(key)
        if value is not None:
            out[key] = str(value)
    buckets = entry.get("buckets")
    if buckets is not None:
        if not isinstance(buckets, int) or not 2 <= buckets <= 40:
            raise ExplorationError("chart buckets must be an integer between 2 and 40")
        out["buckets"] = buckets
    kind = entry.get("kind")
    if kind is not None:
        if kind not in CHART_KINDS:
            raise ExplorationError(f"chart kind must be one of: {', '.join(CHART_KINDS)}")
        out["kind"] = kind
    span = entry.get("span")
    if span is not None:
        if span not in (1, 2):
            raise ExplorationError("chart span must be 1 or 2 columns")
        out["span"] = span
    order = entry.get("order")
    if order is not None:
        if order not in CHART_ORDERS:
            raise ExplorationError(f"chart order must be one of: {', '.join(CHART_ORDERS)}")
        out["order"] = order
    value_query = entry.get("valueQuery")
    if value_query is not None:
        if not isinstance(value_query, str):
            raise ExplorationError("chart valueQuery must be a string")
        out["valueQuery"] = value_query.strip()[:120]
    if out.get("metric", "count") not in ("count", "linked", "unique") and not out.get("measure"):
        raise ExplorationError("a chart with a metric needs a `measure`")
    return out


def _pixels(value: Any, name: str) -> int:
    """A column width is a number of pixels, inside what a table can actually be drawn with."""
    if not isinstance(value, int) or value < 40 or value > 1200:
        raise ExplorationError(f"layout.widths.{name} must be 40–1200 pixels")
    return value


def _layout_columns(raw: dict[str, Any]) -> list[str] | None:
    """The Results table's columns: one table, in the reader's order.

    `tables` is a shape a layout stored while the Results view was briefly a list of tables. Its first table is read as
    the columns so an old row still opens with what it showed; the next save writes `columns`.
    """
    columns = raw.get("columns")
    if columns is None:
        tables = raw.get("tables")
        if tables is None:
            return None
        if not isinstance(tables, list) or not tables or not isinstance(tables[0], list):
            raise ExplorationError("layout.tables must be a list of column lists")
        columns = tables[0]
    if not isinstance(columns, list):
        raise ExplorationError("layout.columns must be a list of property names")
    names = [str(entry).strip() for entry in columns]
    if any(not name for name in names):
        raise ExplorationError("layout.columns cannot hold an empty name")
    return names


def normalize_layout(raw: dict | None) -> dict:
    """Keep the four known keys, refuse a perspective we do not render."""
    if raw is None:
        return {}
    if not isinstance(raw, dict):
        raise ExplorationError("layout must be an object")
    unknown = set(raw) - set(LAYOUT_KEYS)
    if unknown:
        raise ExplorationError(
            f"layout has unknown keys: {', '.join(sorted(unknown))} — it carries "
            f"{', '.join(LAYOUT_KEYS)}"
        )
    out: dict[str, Any] = {}
    charts = raw.get("charts")
    if charts is not None:
        if not isinstance(charts, list):
            raise ExplorationError("layout.charts must be a list of {prop}")
        out["charts"] = [_normalize_chart(entry) for entry in charts]
    columns = _layout_columns(raw)
    if columns is not None:
        out["columns"] = columns
    widths = raw.get("widths")
    if widths is not None:
        if not isinstance(widths, dict):
            raise ExplorationError("layout.widths must be an object of property → pixels")
        out["widths"] = {str(name): _pixels(value, name) for name, value in widths.items()}
    frozen = raw.get("frozen")
    if frozen is not None:
        if not isinstance(frozen, int) or frozen < 0:
            raise ExplorationError("layout.frozen must be a number of columns to pin")
        out["frozen"] = frozen
    wrap = raw.get("wrap")
    if wrap is not None:
        if not isinstance(wrap, bool):
            raise ExplorationError("layout.wrap must be true or false")
        out["wrap"] = wrap
    sorts = raw.get("sorts")
    if sorts is not None:
        if not isinstance(sorts, list):
            raise ExplorationError("layout.sorts must be a list")
        out["sorts"] = sorts
    # Which view the exploration opens on: the charts that filter, or the rows the reader works with. Part of the
    # layout because it is a decision about the type — a queue is opened to work through rows, a decision board to
    # read distributions.
    perspective = raw.get("perspective")
    if perspective is not None:
        if perspective not in PERSPECTIVES:
            raise ExplorationError(f"layout.perspective must be one of: {', '.join(PERSPECTIVES)}")
        out["perspective"] = perspective
    compare = raw.get("compare")
    if compare is not None:
        if not isinstance(compare, str) or not compare.strip():
            raise ExplorationError("layout.compare must be `all` or a saved exploration's id")
        out["compare"] = compare.strip()[:64]
    return out


def validate_visibility(value: str | None) -> str:
    visibility = (value or "private").strip()
    if visibility not in VISIBILITIES:
        raise ExplorationError(f"visibility must be one of: {', '.join(VISIBILITIES)}")
    return visibility


async def effective_layout(
    db: AsyncSession, object_type_id: str, owner_sub: str | None
) -> tuple[dict, str]:
    """The layout an exploration should open with, and where it came from.

    A personal default wins over the global one; with neither, the caller gets `{}` and the client draws the type's
    declared properties, first ones first — the "built-in" layout.
    """
    rows = (
        await db.execute(
            select(ExplorationLayout).where(ExplorationLayout.object_type_id == object_type_id)
        )
    ).scalars().all()
    for row in rows:
        if owner_sub and row.owner_sub == owner_sub:
            return row.layout or {}, "personal"
    for row in rows:
        if row.owner_sub == "":
            return row.layout or {}, "global"
    return {}, "builtin"
