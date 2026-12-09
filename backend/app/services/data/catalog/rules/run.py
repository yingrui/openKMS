"""Run a rule (or a subject's rules) inside one snapshot.

Each operand is a separate query, so a rule evaluated outside a transaction reads the two sides at two
different moments: a write in between produces a failure that never happened (or a pass that hides one), and
neither can be reproduced afterwards. `REPEATABLE READ` costs nothing here and makes the comparison a
comparison of one consistent state.
"""
from __future__ import annotations

import asyncio

from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

from app.database import async_session_maker
from app.models.metric_rule import MetricRule
from app.services.identity.acl.caller import Caller
from app.services.data.catalog.rules.evaluator import EvalResult, evaluate_rule, evaluate_rules_for_subject


#: Serialisation failures under `REPEATABLE READ` are retried rather than serialised up front: a run is
#: idempotent by design (dedupe key + upsert), so repeating it is safe — and holding a lock across the whole
#: run would park a pooled connection per waiter for as long as the slowest evaluation takes.
RETRYABLE_SQLSTATE = "40001"
MAX_ATTEMPTS = 5


def _is_serialization_error(exc: BaseException) -> bool:
    if not isinstance(exc, DBAPIError):
        return False
    for candidate in (exc, exc.orig, getattr(exc.orig, "__cause__", None)):
        state = getattr(candidate, "sqlstate", None) or getattr(candidate, "pgcode", None)
        if state == RETRYABLE_SQLSTATE:
            return True
    text_repr = str(exc)
    return "40001" in text_repr or "could not serialize access" in text_repr


async def evaluate_rule_in_snapshot(
    caller: Caller,
    *,
    rule_id: str,
    dry_run: bool = False,
    values: dict | None = None,
) -> list[EvalResult]:
    """Evaluate one rule; the caller keeps its own session for loading and serialising."""
    for attempt in range(1, MAX_ATTEMPTS + 1):
        session = async_session_maker()
        try:
            await session.execute(text("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ"))
            rule = await session.get(MetricRule, rule_id)
            if rule is None:
                return []
            results = await evaluate_rule(
                session,
                caller,
                rule=rule,
                dry_run=dry_run,
                values=values,
            )
            await session.commit()
            return results
        except DBAPIError as exc:
            await session.rollback()
            if not _is_serialization_error(exc) or attempt == MAX_ATTEMPTS:
                raise
            await asyncio.sleep(0.05 * attempt)
        except Exception:
            await session.rollback()
            raise
        finally:
            await session.close()


async def evaluate_subject_in_snapshot(
    caller: Caller,
    *,
    metric_id: str | None = None,
    limit: int = 100,
    values: dict | None = None,
) -> list[EvalResult]:
    """Every active rule of a subject, all against the same snapshot."""
    for attempt in range(1, MAX_ATTEMPTS + 1):
        session = async_session_maker()
        try:
            await session.execute(text("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ"))
            results = await evaluate_rules_for_subject(
                session,
                caller,
                subject_id=metric_id,
                limit=limit,
                values=values,
            )
            await session.commit()
            return results
        except DBAPIError as exc:
            await session.rollback()
            if not _is_serialization_error(exc) or attempt == MAX_ATTEMPTS:
                raise
            await asyncio.sleep(0.05 * attempt)
        except Exception:
            await session.rollback()
            raise
        finally:
            await session.close()
