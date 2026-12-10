"""Evaluation API for KB search retrieval and QA evaluation."""
import csv
import io
import uuid
from collections.abc import Iterable
from datetime import datetime
from typing import Any

from fastapi import APIRouter, Body, Depends, File, HTTPException, Query, Request, UploadFile
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.auth import require_auth
from app.database import get_db
from app.jobs.defer import defer_task
from app.models.evaluation import Evaluation, EvaluationItem
from app.models.evaluation_run import EvaluationRun, EvaluationRunItem
from app.models.knowledge_base import KnowledgeBase
from app.models.ontology_function import OntologyFunction
from app.models.semantic_model import SemanticModel
from app.models.wiki_models import WikiSpace
from app.schemas.evaluation import (
    DataQuerySource,
    EvaluationCompareResponse,
    EvaluationCompareRow,
    EvaluationCreate,
    EvaluationItemCreate,
    EvaluationItemLastRun,
    EvaluationItemListResponse,
    EvaluationItemResponse,
    EvaluationItemUpdate,
    EvaluationKind,
    EvaluationListResponse,
    EvaluationResponse,
    EvaluationRunListItem,
    EvaluationRunListResponse,
    EvaluationRunRequestBody,
    EvaluationRunResponse,
    EvaluationRunResult,
    EvaluationUpdate,
    SearchResultSnippet,
    KIND_RUN_TYPES,
)
from app.services.identity.acl.data_resource_policy import knowledge_base_visible, wiki_space_visible
from app.services.identity.acl.data_scope import bootstrap_owner_acl
from app.services.evaluations.evaluation_scope import (
    load_evaluation_scoped,
    require_evaluation_manage,
    require_evaluation_write,
)
from app.services.identity.acl.resource_acl_constants import PERM_READ, RT_EVALUATION
from app.services.identity.permissions.permission_resolution import jwt_realm_role_names
from app.services.evaluations.execute import (
    ALLOWED_EVALUATION_TYPES,
    EVALUATION_TYPE_DATA_QUERY,
    EVALUATION_TYPE_QA_ANSWER,
    EVALUATION_TYPE_SEARCH_RETRIEVAL,
    EVALUATION_TYPE_WIKI_CONTENT_COVERAGE,
    EVALUATION_TYPES_WITH_SEARCH_SNIPPETS,
    resolve_judge_override,
)
from app.services.evaluations.evaluation_read import (
    evaluation_to_response,
    item_count,
    list_evaluations_page,
)

router = APIRouter(
    prefix="/evaluations",
    tags=["evaluations"],
    dependencies=[Depends(require_auth)],
)


async def get_evaluation_scoped(
    evaluation_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> Evaluation:
    return await load_evaluation_scoped(db, request, evaluation_id, PERM_READ)


async def get_evaluation_scoped_write(
    evaluation_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> Evaluation:
    ev = await get_evaluation_scoped(evaluation_id, request, db)
    return await require_evaluation_write(db, request, ev)


async def get_evaluation_scoped_manage(
    evaluation_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> Evaluation:
    ev = await get_evaluation_scoped(evaluation_id, request, db)
    return await require_evaluation_manage(db, request, ev)


def _aggregates(item_rows: list[dict]) -> tuple[int, int, float | None]:
    n = len(item_rows)
    if n == 0:
        return 0, 0, None
    pc = sum(1 for r in item_rows if r.get("passed"))
    avg = sum(float(r.get("score", 0)) for r in item_rows) / n
    return n, pc, avg


def _snippet_model_from_dict(s: dict) -> SearchResultSnippet:
    return SearchResultSnippet(
        content=str(s.get("content", "")),
        score=float(s.get("score", 0)),
        source_type=str(s.get("source_type", "unknown")),
    )


def _result_dicts_to_schemas(evaluation_type: str, rows: list[dict]) -> list[EvaluationRunResult]:
    out: list[EvaluationRunResult] = []
    for r in rows:
        detail = r.get("detail") or {}
        srs = [_snippet_model_from_dict(s) for s in (detail.get("search_results") or [])]
        qas = [_snippet_model_from_dict(s) for s in (detail.get("sources") or [])]
        show_search = evaluation_type in EVALUATION_TYPES_WITH_SEARCH_SNIPPETS
        out.append(
            EvaluationRunResult(
                item_id=r["evaluation_item_id"],
                query=r["query"],
                expected_answer=r["expected_answer"],
                search_results=srs if show_search else [],
                generated_answer=detail.get("answer") if evaluation_type == EVALUATION_TYPE_QA_ANSWER else None,
                qa_sources=qas if evaluation_type == EVALUATION_TYPE_QA_ANSWER else [],
                data_queries=(
                    [DataQuerySource(**dq) for dq in (detail.get("data_queries") or [])]
                    if evaluation_type == EVALUATION_TYPE_DATA_QUERY
                    else []
                ),
                coverage=detail.get("coverage") if evaluation_type == EVALUATION_TYPE_DATA_QUERY else None,
                expected_query=r.get("expected_query"),
                uncovered=detail.get("uncovered") or [],
                extra_sources=int(detail.get("extra_sources") or 0),
                judge=detail.get("judge"),
                output=detail.get("output") if isinstance(detail.get("output"), dict) else None,
                trace_nodes=detail.get("trace_nodes") or [],
                pass_=bool(r.get("passed")),
                score=float(r.get("score", 0)),
                reasoning=str(r.get("reasoning", "")),
            )
        )
    return out


def _run_item_to_result(
    ri: EvaluationRunItem, item: EvaluationItem, evaluation_type: str
) -> EvaluationRunResult:
    detail = ri.detail or {}
    srs = [_snippet_model_from_dict(s) for s in (detail.get("search_results") or [])]
    qas = [_snippet_model_from_dict(s) for s in (detail.get("sources") or [])]
    show_search = evaluation_type in EVALUATION_TYPES_WITH_SEARCH_SNIPPETS
    return EvaluationRunResult(
        item_id=item.id,
        query=item.query,
        expected_answer=item.expected_answer,
        search_results=srs if show_search else [],
        generated_answer=detail.get("answer") if evaluation_type == EVALUATION_TYPE_QA_ANSWER else None,
        qa_sources=qas if evaluation_type == EVALUATION_TYPE_QA_ANSWER else [],
        data_queries=(
            [DataQuerySource(**dq) for dq in (detail.get("data_queries") or [])]
            if evaluation_type == EVALUATION_TYPE_DATA_QUERY
            else []
        ),
        coverage=detail.get("coverage") if evaluation_type == EVALUATION_TYPE_DATA_QUERY else None,
        expected_query=item.expected_query,
        uncovered=detail.get("uncovered") or [],
        extra_sources=int(detail.get("extra_sources") or 0),
        judge=detail.get("judge"),
        output=detail.get("output") if isinstance(detail.get("output"), dict) else None,
        trace_nodes=detail.get("trace_nodes") or [],
        pass_=ri.passed,
        score=float(ri.score),
        reasoning=ri.reasoning or "",
    )


def _run_to_response(run: EvaluationRun, results: list[EvaluationRunResult]) -> EvaluationRunResponse:
    return EvaluationRunResponse(
        run_id=run.id,
        report=run.report,
        evaluation_type=run.evaluation_type,
        status=run.status,
        item_count=run.item_count,
        pass_count=run.pass_count,
        avg_score=run.avg_score,
        error_message=run.error_message,
        results=results,
    )


def _validate_kind_inputs(kind: EvaluationKind, *, semantic_model_id: str | None, wiki_space_id: str | None) -> None:
    """`kind` decides what the dataset is for, so it also decides what it must be attached to."""
    if kind == "query" and not semantic_model_id:
        raise HTTPException(status_code=400, detail="A query evaluation must name the semantic model it judges.")
    if kind == "content" and not wiki_space_id:
        raise HTTPException(status_code=400, detail="A content evaluation must name the wiki space it covers.")


def _validate_item_for_kind(
    ev: Evaluation,
    *,
    expected_answer: str | None,
    expected_query: list | None,
    input_payload: dict | None = None,
    expected_output: dict | None = None,
) -> None:
    """A query item is answered by a query; an answer item by a sentence; a function item by JSON in and out."""
    if ev.kind == "function":
        if input_payload is None:
            raise HTTPException(status_code=400, detail="A function item needs input_payload.")
        if not expected_output:
            raise HTTPException(
                status_code=400,
                detail="A function item needs expected_output: the keys the function must produce.",
            )
        return
    if ev.kind == "query":
        if not expected_query:
            raise HTTPException(status_code=400, detail="A query item needs expected_query.")
        return
    if not (expected_answer or "").strip():
        raise HTTPException(status_code=400, detail="This evaluation needs an expected answer for every item.")


# --- CRUD ---


def last_run_verdicts(
    run_id: str,
    at: datetime | None,
    rows: Iterable[tuple[str, bool, float]],
) -> dict[str, "EvaluationItemLastRun"]:
    """The per-item verdicts of one run, keyed by evaluation item.

    Split from the query so the shape is readable on its own: a run covers some of the items (an item added after the
    run has no verdict), and the list shows exactly those.
    """
    return {
        item_id: EvaluationItemLastRun(run_id=run_id, passed=passed, score=score, at=at)
        for item_id, passed, score in rows
    }


@router.get("", response_model=EvaluationListResponse)
async def list_evaluations(
    request: Request,
    knowledge_base_id: str | None = Query(None),
    function_id: str | None = Query(None),
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    db: AsyncSession = Depends(get_db),
):
    return await list_evaluations_page(
        db,
        request,
        knowledge_base_id=knowledge_base_id,
        limit=limit,
        offset=offset,
        function_id=function_id,
    )


@router.post("", response_model=EvaluationResponse, status_code=201)
async def create_evaluation(
    body: EvaluationCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    if bool(body.knowledge_base_id) == bool(body.function_id):
        raise HTTPException(
            status_code=400,
            detail="An evaluation targets exactly one thing: a knowledge base or a function",
        )
    fn = None
    kb = None
    if body.function_id:
        if body.kind != "function":
            raise HTTPException(status_code=400, detail="kind must be 'function' for a function target")
        fn = await db.get(OntologyFunction, body.function_id)
        if not fn:
            raise HTTPException(status_code=404, detail="Function not found")
    else:
        kb = await db.get(KnowledgeBase, body.knowledge_base_id)
        if not kb:
            raise HTTPException(status_code=404, detail="Knowledge base not found")
    p = request.state.openkms_jwt_payload
    sub = p.get("sub")
    if kb is not None and isinstance(sub, str) and not await knowledge_base_visible(db, p, sub, kb):
        raise HTTPException(status_code=404, detail="Knowledge base not found")
    wiki_name = None
    if body.wiki_space_id:
        ws = await db.get(WikiSpace, body.wiki_space_id)
        if not ws:
            raise HTTPException(status_code=404, detail="Wiki space not found")
        if isinstance(sub, str) and not await wiki_space_visible(db, p, sub, ws):
            raise HTTPException(status_code=404, detail="Wiki space not found")
        wiki_name = ws.name
    uname = p.get("preferred_username") or p.get("name")
    _validate_kind_inputs(body.kind, semantic_model_id=body.semantic_model_id, wiki_space_id=body.wiki_space_id)
    if body.semantic_model_id:
        model = await db.get(SemanticModel, body.semantic_model_id)
        if not model:
            raise HTTPException(status_code=404, detail="Semantic model not found")
    ev = Evaluation(
        id=str(uuid.uuid4()),
        name=body.name,
        kind=body.kind,
        knowledge_base_id=body.knowledge_base_id,
        function_id=body.function_id,
        wiki_space_id=body.wiki_space_id,
        semantic_model_id=body.semantic_model_id,
        data_resource_id=body.data_resource_id,
        description=body.description,
        created_by=sub if isinstance(sub, str) else None,
        created_by_name=str(uname)[:256] if isinstance(uname, str) and uname.strip() else None,
        created_by_roles=sorted(jwt_realm_role_names(p)),
    )
    db.add(ev)
    await db.flush()
    if isinstance(sub, str):
        await bootstrap_owner_acl(db, RT_EVALUATION, ev.id, sub)
    await db.commit()
    await db.refresh(ev)
    return evaluation_to_response(
        ev,
        kb.name if kb else None,
        wiki_name,
        0,
        (fn.api_name, fn.display_name) if fn else (None, None),
    )


@router.get("/{evaluation_id}", response_model=EvaluationResponse)
async def get_evaluation(
    evaluation_id: str,
    ev: Evaluation = Depends(get_evaluation_scoped),
    db: AsyncSession = Depends(get_db),
):
    kb = await db.get(KnowledgeBase, ev.knowledge_base_id)
    count = await item_count(db, ev.id)
    wiki = await db.get(WikiSpace, ev.wiki_space_id) if ev.wiki_space_id else None
    return evaluation_to_response(ev, kb.name if kb else None, wiki.name if wiki else None, count)


@router.put("/{evaluation_id}", response_model=EvaluationResponse)
async def update_evaluation(
    evaluation_id: str,
    body: EvaluationUpdate,
    request: Request,
    ev: Evaluation = Depends(get_evaluation_scoped_write),
    db: AsyncSession = Depends(get_db),
):
    data = body.model_dump(exclude_unset=True)
    p = request.state.openkms_jwt_payload
    sub = p.get("sub")
    for field, value in data.items():
        if field == "wiki_space_id":
            if value in (None, ""):
                ev.wiki_space_id = None
            else:
                ws = await db.get(WikiSpace, value)
                if not ws:
                    raise HTTPException(status_code=404, detail="Wiki space not found")
                if isinstance(sub, str) and not await wiki_space_visible(db, p, sub, ws):
                    raise HTTPException(status_code=404, detail="Wiki space not found")
                ev.wiki_space_id = value
        elif field == "knowledge_base_id":
            kb = await db.get(KnowledgeBase, value)
            if not kb:
                raise HTTPException(status_code=404, detail="Knowledge base not found")
            if isinstance(sub, str) and not await knowledge_base_visible(db, p, sub, kb):
                raise HTTPException(status_code=404, detail="Knowledge base not found")
            ev.knowledge_base_id = value
        else:
            setattr(ev, field, value)
    await db.flush()
    await db.refresh(ev)
    kb = await db.get(KnowledgeBase, ev.knowledge_base_id)
    count = await item_count(db, ev.id)
    wiki = await db.get(WikiSpace, ev.wiki_space_id) if ev.wiki_space_id else None
    return evaluation_to_response(ev, kb.name if kb else None, wiki.name if wiki else None, count)


@router.delete("/{evaluation_id}", status_code=204)
async def delete_evaluation(
    evaluation_id: str,
    ev: Evaluation = Depends(get_evaluation_scoped_manage),
    db: AsyncSession = Depends(get_db),
):
    await db.delete(ev)


# --- Items ---


@router.get("/{evaluation_id}/items", response_model=EvaluationItemListResponse)
async def list_evaluation_items(
    evaluation_id: str,
    offset: int = Query(0, ge=0),
    limit: int = Query(10, ge=1, le=200),
    ev: Evaluation = Depends(get_evaluation_scoped),
    db: AsyncSession = Depends(get_db),
):
    count_q = await db.execute(
        select(func.count()).select_from(EvaluationItem).where(EvaluationItem.evaluation_id == evaluation_id)
    )
    total = count_q.scalar_one()
    result = await db.execute(
        select(EvaluationItem)
        .where(EvaluationItem.evaluation_id == evaluation_id)
        .order_by(EvaluationItem.sort_order, EvaluationItem.created_at)
        .offset(offset)
        .limit(limit)
    )
    item_rows = result.scalars().all()

    # The verdict from the most recent run, joined onto the items: a test list is read to see what still fails, and
    # asking the run history for it per row would be one request per row.
    last_run = (
        await db.execute(
            select(EvaluationRun.id, EvaluationRun.created_at)
            .where(EvaluationRun.evaluation_id == evaluation_id)
            .order_by(EvaluationRun.created_at.desc())
            .limit(1)
        )
    ).first()
    verdicts: dict[str, EvaluationItemLastRun] = {}
    if last_run is not None and item_rows:
        rows = await db.execute(
            select(
                EvaluationRunItem.evaluation_item_id,
                EvaluationRunItem.passed,
                EvaluationRunItem.score,
            ).where(
                EvaluationRunItem.evaluation_run_id == last_run.id,
                EvaluationRunItem.evaluation_item_id.in_([i.id for i in item_rows]),
            )
        )
        verdicts = last_run_verdicts(last_run.id, last_run.created_at, rows.all())

    return EvaluationItemListResponse(
        items=[
            EvaluationItemResponse.model_validate(i).model_copy(
                update={"last_run": verdicts.get(i.id)}
            )
            for i in item_rows
        ],
        total=total,
    )


@router.post("/{evaluation_id}/items", response_model=EvaluationItemResponse, status_code=201)
async def create_evaluation_item(
    evaluation_id: str,
    body: EvaluationItemCreate,
    ev: Evaluation = Depends(get_evaluation_scoped_write),
    db: AsyncSession = Depends(get_db),
):
    _validate_item_for_kind(
        ev,
        expected_answer=body.expected_answer,
        expected_query=body.expected_query,
        input_payload=body.input_payload,
        expected_output=body.expected_output,
    )
    item = EvaluationItem(
        id=str(uuid.uuid4()),
        evaluation_id=evaluation_id,
        query=body.query,
        expected_answer=None if ev.kind == "query" else body.expected_answer,
        topic=body.topic,
        sort_order=body.sort_order,
        expected_query=body.expected_query,
        input_payload=body.input_payload,
        expected_output=body.expected_output,
    )
    db.add(item)
    await db.flush()
    await db.refresh(item)
    return EvaluationItemResponse.model_validate(item)


@router.put("/{evaluation_id}/items/{item_id}", response_model=EvaluationItemResponse)
async def update_evaluation_item(
    evaluation_id: str,
    item_id: str,
    body: EvaluationItemUpdate,
    ev: Evaluation = Depends(get_evaluation_scoped_write),
    db: AsyncSession = Depends(get_db),
):
    item = await db.get(EvaluationItem, item_id)
    if not item or item.evaluation_id != evaluation_id:
        raise HTTPException(status_code=404, detail="Evaluation item not found")
    patch = body.model_dump(exclude_unset=True)
    _validate_item_for_kind(
        ev,
        expected_answer=patch.get("expected_answer", item.expected_answer),
        expected_query=patch.get("expected_query", item.expected_query),
        input_payload=patch.get("input_payload", item.input_payload),
        expected_output=patch.get("expected_output", item.expected_output),
    )
    for field, value in patch.items():
        setattr(item, field, value)
    await db.flush()
    await db.refresh(item)
    return EvaluationItemResponse.model_validate(item)


@router.post("/{evaluation_id}/items/import")
async def import_evaluation_items(
    evaluation_id: str,
    file: UploadFile = File(...),
    ev: Evaluation = Depends(get_evaluation_scoped_write),
    db: AsyncSession = Depends(get_db),
):
    """Import evaluation items from a CSV file. Expected columns: topic (optional), query, answer or expected_answer."""
    if ev.kind == "query":
        raise HTTPException(
            status_code=400,
            detail="A query evaluation is edited in the table: its items carry expected queries, not answers.",
        )
    if not file.filename or not file.filename.lower().endswith(".csv"):
        raise HTTPException(status_code=400, detail="File must be a CSV")

    content = await file.read()
    try:
        text = content.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise HTTPException(status_code=400, detail="CSV must be UTF-8 encoded") from None

    reader = csv.DictReader(io.StringIO(text))
    if not reader.fieldnames:
        raise HTTPException(status_code=400, detail="CSV has no headers")

    normalized = {h.strip().lower(): h for h in reader.fieldnames}
    query_col = normalized.get("query")
    answer_col = normalized.get("answer") or normalized.get("expected_answer")
    topic_col = normalized.get("topic")

    if not query_col or not answer_col:
        raise HTTPException(
            status_code=400,
            detail="CSV must have 'query' and 'answer' (or 'expected_answer') columns",
        )

    created = 0
    for idx, row in enumerate(reader):
        query = (row.get(query_col) or "").strip()
        expected = (row.get(answer_col) or "").strip()
        if not query or not expected:
            continue
        topic_val = (row.get(topic_col) or "").strip() if topic_col else None
        topic_val = topic_val or None

        item = EvaluationItem(
            id=str(uuid.uuid4()),
            evaluation_id=evaluation_id,
            query=query,
            expected_answer=expected,
            topic=topic_val,
            sort_order=idx,
        )
        db.add(item)
        created += 1

    await db.flush()
    return {"imported": created}


@router.delete("/{evaluation_id}/items/{item_id}", status_code=204)
async def delete_evaluation_item(
    evaluation_id: str,
    item_id: str,
    ev: Evaluation = Depends(get_evaluation_scoped_write),
    db: AsyncSession = Depends(get_db),
):
    item = await db.get(EvaluationItem, item_id)
    if not item or item.evaluation_id != evaluation_id:
        raise HTTPException(status_code=404, detail="Evaluation item not found")
    await db.delete(item)


# --- Run evaluation & persisted reports ---


@router.get("/{evaluation_id}/runs/compare", response_model=EvaluationCompareResponse)
async def compare_evaluation_runs(
    evaluation_id: str,
    run_a: str = Query(..., description="First evaluation run id"),
    run_b: str = Query(..., description="Second evaluation run id"),
    _: Evaluation = Depends(get_evaluation_scoped),
    db: AsyncSession = Depends(get_db),
):
    """Compare two runs item-by-item (pass/score deltas)."""
    ra = await db.get(EvaluationRun, run_a)
    rb = await db.get(EvaluationRun, run_b)
    if not ra or ra.evaluation_id != evaluation_id:
        raise HTTPException(status_code=404, detail="Run A not found for this evaluation")
    if not rb or rb.evaluation_id != evaluation_id:
        raise HTTPException(status_code=404, detail="Run B not found for this evaluation")

    res_a = await db.execute(
        select(EvaluationRunItem).where(EvaluationRunItem.evaluation_run_id == run_a)
    )
    res_b = await db.execute(
        select(EvaluationRunItem).where(EvaluationRunItem.evaluation_run_id == run_b)
    )
    map_a = {x.evaluation_item_id: x for x in res_a.scalars().all()}
    map_b = {x.evaluation_item_id: x for x in res_b.scalars().all()}

    order_res = await db.execute(
        select(EvaluationItem)
        .where(EvaluationItem.evaluation_id == evaluation_id)
        .order_by(EvaluationItem.sort_order, EvaluationItem.created_at)
    )
    items_ordered = order_res.scalars().all()

    cmp_rows: list[EvaluationCompareRow] = []
    for it in items_ordered:
        ia = map_a.get(it.id)
        ib = map_b.get(it.id)
        if not ia or not ib:
            continue
        pa, pb = ia.passed, ib.passed
        sa, sb = float(ia.score), float(ib.score)
        cmp_rows.append(
            EvaluationCompareRow(
                evaluation_item_id=it.id,
                query=it.query,
                expected_answer=it.expected_answer,
                pass_a=pa,
                score_a=sa,
                pass_b=pb,
                score_b=sb,
                pass_changed=pa != pb,
                score_delta=round(sb - sa, 4),
            )
        )

    return EvaluationCompareResponse(
        run_a_id=run_a,
        run_b_id=run_b,
        evaluation_type_a=ra.evaluation_type,
        evaluation_type_b=rb.evaluation_type,
        rows=cmp_rows,
    )


@router.get("/{evaluation_id}/runs", response_model=EvaluationRunListResponse)
async def list_evaluation_runs(
    evaluation_id: str,
    offset: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    ev: Evaluation = Depends(get_evaluation_scoped),
    db: AsyncSession = Depends(get_db),
):
    count_q = await db.execute(
        select(func.count()).select_from(EvaluationRun).where(EvaluationRun.evaluation_id == evaluation_id)
    )
    total = count_q.scalar_one()

    result = await db.execute(
        select(EvaluationRun)
        .where(EvaluationRun.evaluation_id == evaluation_id)
        .order_by(EvaluationRun.created_at.desc())
        .offset(offset)
        .limit(limit)
    )
    runs = result.scalars().all()
    items = [
        EvaluationRunListItem(
            id=r.id,
            evaluation_type=r.evaluation_type,
            status=r.status,
            item_count=r.item_count,
            pass_count=r.pass_count,
            avg_score=r.avg_score,
            created_at=r.created_at,
        )
        for r in runs
    ]
    return EvaluationRunListResponse(items=items, total=total)


@router.get("/{evaluation_id}/runs/{run_id}", response_model=EvaluationRunResponse)
async def get_evaluation_run(
    evaluation_id: str,
    run_id: str,
    ev: Evaluation = Depends(get_evaluation_scoped),
    db: AsyncSession = Depends(get_db),
):
    run = await db.get(EvaluationRun, run_id)
    if not run or run.evaluation_id != evaluation_id:
        raise HTTPException(status_code=404, detail="Evaluation run not found")

    result = await db.execute(
        select(EvaluationRunItem, EvaluationItem)
        .join(
            EvaluationItem,
            EvaluationItem.id == EvaluationRunItem.evaluation_item_id,
        )
        .where(EvaluationRunItem.evaluation_run_id == run_id)
        .order_by(EvaluationItem.sort_order, EvaluationItem.created_at)
    )
    pairs = result.all()
    results = [_run_item_to_result(ri, item, run.evaluation_type) for ri, item in pairs]
    return _run_to_response(run, results)


@router.delete("/{evaluation_id}/runs/{run_id}", status_code=204)
async def delete_evaluation_run(
    evaluation_id: str,
    run_id: str,
    ev: Evaluation = Depends(get_evaluation_scoped_write),
    db: AsyncSession = Depends(get_db),
):
    run = await db.get(EvaluationRun, run_id)
    if not run or run.evaluation_id != evaluation_id:
        raise HTTPException(status_code=404, detail="Evaluation run not found")
    await db.delete(run)


@router.post("/{evaluation_id}/run", response_model=EvaluationRunResponse)
async def run_evaluation(
    evaluation_id: str,
    request: Request,
    body: EvaluationRunRequestBody = Body(default_factory=EvaluationRunRequestBody),
    token: str = Depends(require_auth),
    ev: Evaluation = Depends(get_evaluation_scoped_write),
    db: AsyncSession = Depends(get_db),
):
    """Queue a run: validate, write the run row, hand the work to the worker.

    The response carries the run id and the job id; results arrive in the run, minutes later, and the page follows both.
    """
    eval_type = _resolve_run_type(ev, body.evaluation_type)
    if ev.function_id:
        # A function evaluation has no knowledge base: its target is the function's published version.
        kb = None
        _require_run_prerequisites(ev, None, eval_type)
        judge_model_id = body.judge_model_id
    else:
        kb = await db.get(KnowledgeBase, ev.knowledge_base_id)
        if not kb:
            raise HTTPException(status_code=404, detail="Knowledge base not found")
        _require_run_prerequisites(ev, kb, eval_type)
        judge_model_id, _judge_config = await resolve_judge_override(db, kb, body.judge_model_id)
    language = body.language or "en"
    wiki = await db.get(WikiSpace, ev.wiki_space_id) if ev.wiki_space_id else None
    requested_by = getattr(request.state, "openkms_jwt_payload", {}).get("sub")

    from app.jobs.tasks import run_evaluation
    from app.services.evaluations.run_job import create_run

    item_ids = _resolve_item_scope(body)

    run = await create_run(
        db,
        evaluation=ev,
        evaluation_type=eval_type,
        judge_model_id=judge_model_id,
        item_ids=item_ids,
        language=language,
        requested_by=requested_by if isinstance(requested_by, str) else None,
    config_snapshot=await _config_snapshot(db, ev, eval_type, judge_model_id, language, wiki),
    )
    await db.commit()

    # The run itself happens in the worker; the request only queues it. Minutes of work leave no request open, and the
    # page follows the job (existing /api/jobs) and the run row rather than holding a connection.
    from app.services.evaluations.run_job import run_item_count

    job_id = await defer_task(
        run_evaluation,
        run_id=run.id,
        # Carried in the job args so the Jobs page says what is running — which evaluation, which items, in which
        # language. The count alone cannot answer "which one".
        evaluation_id=ev.id,
        evaluation_name=ev.name,
        evaluation_type=eval_type,
        item_ids=item_ids,
        item_count=await run_item_count(db, ev.id, item_ids),
        language=language,
    )
    return _run_to_response(run, []).model_copy(update={"job_id": int(job_id)})


def _resolve_run_type(ev: Evaluation, requested: str | None) -> str:
    """The run type asked for, checked against the kinds of both the dataset and the allowed set."""
    eval_type = (requested or "").strip() or EVALUATION_TYPE_SEARCH_RETRIEVAL
    if eval_type not in ALLOWED_EVALUATION_TYPES:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid evaluation_type. Allowed: {', '.join(sorted(ALLOWED_EVALUATION_TYPES))}",
        )
    allowed_for_kind = KIND_RUN_TYPES.get(ev.kind, ())
    if allowed_for_kind and eval_type not in allowed_for_kind:
        raise HTTPException(
            status_code=400,
            detail=(
                f"This evaluation holds {ev.kind} items, so it can only be run as: "
                f"{', '.join(allowed_for_kind)}."
            ),
        )
    return eval_type


def _require_run_prerequisites(ev: Evaluation, kb: KnowledgeBase | None, eval_type: str) -> None:
    """What the chosen run type needs to exist before it can start."""
    if eval_type == "function_output":
        if not ev.function_id:
            raise HTTPException(status_code=400, detail="This evaluation has no function")
        return
    assert kb is not None  # every other run type needs the knowledge base it was created with
    if eval_type == EVALUATION_TYPE_SEARCH_RETRIEVAL and not kb.embedding_model_id:
        raise HTTPException(
            status_code=400,
            detail="No embedding model configured for this knowledge base. Configure it in KB Settings.",
        )
    if eval_type == EVALUATION_TYPE_WIKI_CONTENT_COVERAGE and not ev.wiki_space_id:
        raise HTTPException(
            status_code=400,
            detail="This evaluation type requires a linked wiki space. Set it under evaluation settings.",
        )


def _resolve_item_scope(body: EvaluationRunRequestBody) -> list[str] | None:
    """Which items to run, and a refusal when the request contradicts itself (subset without ids)."""
    if body.item_scope == "subset" and not body.item_ids:
        raise HTTPException(status_code=400, detail="A subset run needs item_ids; none were sent.")
    if body.item_ids is not None and not body.item_ids:
        raise HTTPException(status_code=400, detail="No items selected to run.")
    return body.item_ids if body.item_scope == "subset" else None


async def _config_snapshot(
    db: AsyncSession,
    ev: Evaluation,
    eval_type: str,
    judge_model_id: str,
    language: str,
    wiki: WikiSpace | None,
) -> dict[str, Any]:
    if eval_type == "function_output" and ev.function_id:
        from app.models.ontology_function import OntologyFunction
        from app.services.evaluations.function_execute import version_snapshot

        fn = await db.get(OntologyFunction, ev.function_id)
        snapshot = version_snapshot(fn, None) if fn is not None else {"target": "function"}
        return {"judge_model_id": judge_model_id, "language": language, **snapshot}
    if eval_type == EVALUATION_TYPE_WIKI_CONTENT_COVERAGE:
        return {
            "judge_model_id": judge_model_id,
            "language": language,
            "wiki_space_id": ev.wiki_space_id,
            "semantic_match_top_k": wiki.semantic_match_top_k if wiki else None,
            "semantic_similarity_threshold": wiki.semantic_similarity_threshold if wiki else None,
        }
    return {"judge_model_id": judge_model_id, "language": language, "top_k": 10, "search_type": "all"}


from app.api.eval_agent_conversations import router as eval_agent_conversations_router

router.include_router(eval_agent_conversations_router)
