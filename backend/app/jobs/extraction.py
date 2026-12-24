"""Procrastinate task: extract candidates for one source in a Knowledge Extractor run."""

from __future__ import annotations

from datetime import datetime, timezone

from procrastinate.job_context import JobContext

from app.jobs import job_app


@job_app.task(name="knowledge_extractor.extract_item", pass_context=True, retry=1)
async def extract_item_task(context: JobContext, run_id: str, item_id: str) -> None:
    """Run extraction for one run item and finalise the run when the last item ends."""
    from app.database import async_session_maker
    from app.models.knowledge_extractor import KnowledgeExtractorRun, KnowledgeExtractorRunItem
    from app.services.knowledge_extractor.context import load_type_context
    from app.services.knowledge_extractor.extraction import extract_item_candidates
    from app.services.knowledge_extractor.llm import load_chat_model
    from app.services.knowledge_extractor.runs import finalize_run

    async with async_session_maker() as db:
        run = await db.get(KnowledgeExtractorRun, run_id)
        item = await db.get(KnowledgeExtractorRunItem, item_id)
        if not run or not item:
            return
        now = datetime.now(timezone.utc)
        if run.status == "queued":
            run.status = "running"
        if run.started_at is None:
            run.started_at = now
        item.status = "running"
        item.started_at = now
        await db.commit()

        try:
            if not run.model_id:
                raise ValueError("run has no model snapshot; create a new run")
            model = await load_chat_model(db, run.model_id)
            mapping = run.mapping_snapshot or {}
            type_ctx = await load_type_context(db, mapping)
            await extract_item_candidates(
                db,
                run=run,
                item=item,
                mapping=mapping,
                type_ctx=type_ctx,
                model=model,
            )
            await db.commit()
        except Exception as exc:  # noqa: BLE001 - one failed source must not take the run down
            await db.rollback()
            item = await db.get(KnowledgeExtractorRunItem, item_id)
            if item is not None:
                item.status = "failed"
                item.error = f"{type(exc).__name__}: {exc}"[:2000]
                item.finished_at = datetime.now(timezone.utc)
                await db.commit()

        await finalize_run(db, run_id)
        await db.commit()
