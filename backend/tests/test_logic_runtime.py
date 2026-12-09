"""Logic functions: rendering, validation, and what a run leaves behind.

The model is faked (`FunctionModel`), so these tests are about the flow semantics and the trace — not about an
provider. That is the half we can pin: prompts are rendered before the call, an unsupported node is refused before
anything is saved, a bad answer is a node failure rather than a truncated one, and every node lands in the trace with
the prompt that was actually sent.
"""

from __future__ import annotations

import json
from types import SimpleNamespace

import pytest
from pydantic_ai.messages import ModelResponse, TextPart, ToolCallPart
from pydantic_ai.models.function import AgentInfo, FunctionModel

from app.services.ontology_manager.logic_runtime import (
    FlowError,
    missing_references,
    render_template,
    run_flow,
)
from app.services.ontology_manager.logic_validate import validate_flow_spec

SCHEMA = {"type": "object", "properties": {"answer": {"type": "string"}}, "required": ["answer"]}


def _spec(**node):
    return {"nodes": [{"id": "n1", "kind": "model", "prompt": "Q: {{input.q}}", **node}]}


def _handler(reply: str):
    def handler(_messages, _info: AgentInfo) -> ModelResponse:
        return ModelResponse(parts=[TextPart(reply)])

    return handler


async def _factory(_model_id: str | None):
    return FunctionModel(_handler(json.dumps({"answer": "42"})))


class TestValidation:
    def test_rejects_a_missing_or_empty_node_list(self):
        assert validate_flow_spec(None) == ["flow_spec must be an object"]
        assert validate_flow_spec({}) == ["flow_spec.nodes must be a non-empty list"]

    def test_rejects_node_kinds_that_are_not_implemented_yet(self):
        errors = validate_flow_spec({"nodes": [{"id": "n1", "kind": "map"}]})
        assert any("'map' is not supported yet" in e for e in errors)

    def test_rejects_duplicate_ids_and_missing_prompts(self):
        errors = validate_flow_spec(
            {
                "nodes": [
                    {"id": "n1", "kind": "model", "prompt": "a"},
                    {"id": "n1", "kind": "model", "prompt": ""},
                ]
            }
        )
        assert any("duplicated" in e for e in errors)
        assert any("prompt is required" in e for e in errors)

    def test_accepts_a_single_model_node(self):
        assert validate_flow_spec(_spec(output_schema=SCHEMA)) == []


class TestTemplate:
    def test_substitutes_inputs_and_earlier_node_outputs(self):
        rendered = render_template(
            "q={{input.q}} prev={{n1.answer}}",
            {"input": {"q": "life"}, "n1": {"answer": "42"}},
        )
        assert rendered == "q=life prev=42"

    def test_serialises_objects_instead_of_printing_repr(self):
        rendered = render_template("{{input.obj}}", {"input": {"obj": {"a": 1}}})
        assert json.loads(rendered) == {"a": 1}

    def test_reports_what_the_prompt_asked_for_and_did_not_get(self):
        assert missing_references("{{input.q}} {{input.nope}}", {"input": {"q": "x"}}) == [
            "input.nope"
        ]


class TestRun:
    @pytest.mark.asyncio
    async def test_a_model_node_returns_the_structured_output_and_traces_the_prompt(self):
        outcome = await run_flow(
            _spec(output_schema=SCHEMA), {"q": "life"}, model_factory=_factory
        )

        assert outcome.status == "ok"
        assert outcome.output == {"answer": "42"}
        node = outcome.trace["nodes"][0]
        assert node["ok"] is True
        assert node["prompt_sent"] == "Q: life"
        assert node["usage"]["requests"] == 1
        assert node["duration_ms"] >= 0

    @pytest.mark.asyncio
    async def test_the_output_reference_picks_which_node_answers(self):
        spec = {
            "nodes": [
                {"id": "a", "kind": "model", "prompt": "first", "output_schema": SCHEMA},
                {"id": "b", "kind": "model", "prompt": "second", "output_schema": SCHEMA},
            ],
            "output": "{{a}}",
        }
        outcome = await run_flow(spec, {}, model_factory=_factory)

        assert outcome.status == "ok"
        assert len(outcome.trace["nodes"]) == 2
        assert outcome.output == {"answer": "42"}

    @pytest.mark.asyncio
    async def test_a_model_error_fails_the_node_and_says_which_one(self):
        async def factory(_model_id: str | None):
            return FunctionModel(_handler("not json at all"))

        outcome = await run_flow(
            _spec(output_schema=SCHEMA), {"q": "life"}, model_factory=factory
        )

        assert outcome.status == "error"
        assert outcome.error is not None and outcome.error.startswith("n1:")
        assert outcome.trace["nodes"][0]["ok"] is False
        # The prompt is kept even on failure: that is the only way to see what was asked.
        assert outcome.trace["nodes"][0]["prompt_sent"] == "Q: life"

    @pytest.mark.asyncio
    async def test_an_unavailable_model_is_a_flow_error_not_a_crash(self):
        async def factory(_model_id: str | None):
            raise FlowError("no usable model 'model_x'")

        outcome = await run_flow(_spec(), {}, model_factory=factory)

        assert outcome.status == "error"
        assert "no usable model" in (outcome.error or "")

    @pytest.mark.asyncio
    async def test_an_invalid_spec_never_calls_a_model(self):
        called = False

        async def factory(_model_id: str | None):
            nonlocal called
            called = True
            return FunctionModel(_handler(json.dumps({"answer": "42"})))

        outcome = await run_flow({"nodes": [{"id": "n1", "kind": "loop"}]}, {}, model_factory=factory)

        assert outcome.status == "error"
        assert called is False


class TestDraftExecution:
    """The editor runs what is on screen; that path must not depend on a saved version."""

    @pytest.mark.asyncio
    async def test_a_draft_runs_the_spec_it_is_given(self, monkeypatch):
        from app.services.ontology_manager import function_service
        from app.services.ontology_manager.execution_service import dry_run_flow

        async def fake_latest(_db, _function_id):
            return SimpleNamespace(id="v-1")

        monkeypatch.setattr(function_service, "latest_version", fake_latest)

        class FakeDb:
            """Enough session for the draft record: it is written, and marked as a draft."""

            def __init__(self):
                self.added: list = []
                self.commits = 0
                self.rollbacks = 0

            async def commit(self):
                self.commits += 1

            async def rollback(self):
                self.rollbacks += 1

            def add(self, row):
                self.added.append(row)

        db = FakeDb()
        fn = type("Fn", (), {"id": "fn-1", "source": "logic"})()
        # `latest_version` reads the session; the record itself is what this case is about.
        outcome = await dry_run_flow(
            db,
            fn,
            flow_spec=_spec(output_schema=SCHEMA),
            input_payload={"q": "life"},
            model_factory=_factory,
        )

        assert outcome.status == "ok"
        assert outcome.output == {"answer": "42"}
        # A preview is a run: recorded, but flagged so the history never reads it as production behaviour.
        assert outcome.trace is not None and outcome.trace.get("draft") is True
        assert db.commits == 1

    @pytest.mark.asyncio
    async def test_a_code_function_has_no_flow_to_run(self):
        from fastapi import HTTPException

        from app.services.ontology_manager.execution_service import dry_run_flow

        fn = type("Fn", (), {"source": "code"})()
        with pytest.raises(HTTPException) as exc:
            await dry_run_flow(None, fn, flow_spec=_spec(), input_payload={})
        assert exc.value.status_code == 400


class TestTypedInputs:
    """Declared inputs are a contract: AIP Logic's input board, minus the object/object-set types we do not have."""

    @pytest.mark.asyncio
    async def test_a_missing_input_names_itself(self):
        spec = {"inputs": [{"name": "email", "type": "string"}], **_spec()}
        outcome = await run_flow(spec, {}, model_factory=_factory)
        assert outcome.status == "error"
        assert outcome.error == "input 'email' is required"

    @pytest.mark.asyncio
    async def test_a_mistyped_input_is_refused_before_the_model_is_called(self):
        called = False

        async def factory(_model_id: str | None):
            nonlocal called
            called = True
            return FunctionModel(_handler(json.dumps({"answer": "42"})))

        spec = {"inputs": [{"name": "count", "type": "integer"}], **_spec()}
        outcome = await run_flow(spec, {"count": "three"}, model_factory=factory)
        assert outcome.status == "error"
        assert "expected integer but got str" in (outcome.error or "")
        assert called is False

    @pytest.mark.asyncio
    async def test_a_boolean_is_not_a_number(self):
        spec = {"inputs": [{"name": "n", "type": "number"}], **_spec()}
        outcome = await run_flow(spec, {"n": True}, model_factory=_factory)
        assert outcome.status == "error"
        assert "got boolean" in (outcome.error or "")

    @pytest.mark.asyncio
    async def test_an_object_input_is_accepted_and_readable_by_path(self):
        spec = {
            "inputs": [{"name": "customer", "type": "object", "object_type": "Customer"}],
            "nodes": [
                {"id": "n1", "kind": "model", "prompt": "Name: {{input.customer.name}}", "output_schema": SCHEMA}
            ],
        }
        outcome = await run_flow(spec, {"customer": {"name": "Ada"}}, model_factory=_factory)
        assert outcome.status == "ok"
        assert outcome.trace["nodes"][0]["prompt_sent"] == "Name: Ada"


class TestTools:
    """One `query_objects` tool: the model asks, we call openKMS as the caller, only granted properties come back."""

    def _spec_with_tool(self, **tool):
        return {
            "nodes": [
                {
                    "id": "n1",
                    "kind": "model",
                    "prompt": "Find similar complaints",
                    "output_schema": SCHEMA,
                    "tools": [
                        {
                            "kind": "query_objects",
                            "object_type": "Complaint",
                            "properties": ["title"],
                            "limit": 3,
                            **tool,
                        }
                    ],
                }
            ]
        }

    def test_tool_configuration_is_validated(self):
        errors = validate_flow_spec(
            {
                "nodes": [
                    {
                        "id": "n1",
                        "kind": "model",
                        "prompt": "x",
                        "tools": [{"kind": "query_objects", "object_type": "", "limit": 99}],
                    }
                ]
            }
        )
        assert any("object_type is required" in e for e in errors)
        assert any("between 1 and" in e for e in errors)

    @pytest.mark.asyncio
    async def test_the_model_asks_and_only_granted_properties_reach_it(self):
        seen: list[dict] = []
        turns = {"n": 0}
        second_turn: list[str] = []

        async def runner(tool: dict, arguments: dict) -> list[dict]:
            seen.append({"tool": tool, "arguments": arguments})
            # `body` was not granted: it must not appear in what the model receives.
            return [{"title": "Charged twice", "body": "secret detail"}]

        def handler(messages, _info: AgentInfo) -> ModelResponse:
            turns["n"] += 1
            if turns["n"] == 1:
                return ModelResponse(
                    parts=[ToolCallPart(tool_name="query_objects_Complaint", args={"search": "invoice"})]
                )
            second_turn.append(json.dumps(messages, default=str))
            return ModelResponse(parts=[TextPart(json.dumps({"answer": "42"}))])

        async def factory(_model_id: str | None):
            return FunctionModel(handler)

        outcome = await run_flow(
            self._spec_with_tool(), {}, model_factory=factory, tool_runner=runner
        )

        assert outcome.status == "ok", outcome.error
        assert outcome.output == {"answer": "42"}
        # The flow's own configuration, not the model's arguments, decides what is read.
        assert seen[0]["tool"]["object_type"] == "Complaint"
        assert seen[0]["tool"]["limit"] == 3
        assert "invoice" in json.dumps(seen[0]["arguments"])

        node = outcome.trace["nodes"][0]
        assert node["tool_calls"][0]["tool"] == "query_objects"
        assert node["tool_calls"][0]["ok"] is True
        assert node["tool_calls"][0]["rows"] == 1

        fed_back = "".join(second_turn)
        assert "Charged twice" in fed_back
        assert "secret detail" not in fed_back, "an ungranted property must not reach the model"

    @pytest.mark.asyncio
    async def test_a_denied_read_fails_through_to_the_node(self):
        async def runner(_tool: dict, _arguments: dict) -> list[dict]:
            raise FlowError("not allowed to read 'Complaint'")

        turns = {"n": 0}

        def handler(_messages, _info: AgentInfo) -> ModelResponse:
            turns["n"] += 1
            if turns["n"] == 1:
                return ModelResponse(
                    parts=[ToolCallPart(tool_name="query_objects_Complaint", args={"search": "x"})]
                )
            return ModelResponse(parts=[TextPart(json.dumps({"answer": "42"}))])

        async def factory(_model_id: str | None):
            return FunctionModel(handler)

        outcome = await run_flow(
            self._spec_with_tool(), {}, model_factory=factory, tool_runner=runner
        )

        assert outcome.status == "error"
        assert "not allowed to read" in (outcome.error or "")
        assert outcome.trace["nodes"][0]["ok"] is False


class TestCallFunctionTool:
    """Calling a published function from a flow: same depth/cycle guard the SDK path has."""

    def _spec(self, **tool):
        return {
            "nodes": [
                {
                    "id": "n1",
                    "kind": "model",
                    "prompt": "Use the tool",
                    "output_schema": SCHEMA,
                    "tools": [{"kind": "call_function", "function": "findSimilarComplaint", **tool}],
                }
            ]
        }

    def test_the_function_name_is_required(self):
        errors = validate_flow_spec(
            {"nodes": [{"id": "n1", "kind": "model", "prompt": "x", "tools": [{"kind": "call_function"}]}]}
        )
        assert any("function is required" in e for e in errors)

    @pytest.mark.asyncio
    async def test_the_model_can_call_a_published_function(self):
        asked: list[dict] = []
        turns = {"n": 0}

        async def runner(tool: dict, arguments: dict):
            asked.append({"tool": tool, "arguments": arguments})
            return {"similar": ["a", "b"]}

        def handler(_messages, _info: AgentInfo) -> ModelResponse:
            turns["n"] += 1
            if turns["n"] == 1:
                return ModelResponse(
                    parts=[ToolCallPart(tool_name="call_findSimilarComplaint", args={"text": "invoice"})]
                )
            return ModelResponse(parts=[TextPart(json.dumps({"answer": "42"}))])

        async def factory(_model_id: str | None):
            return FunctionModel(handler)

        outcome = await run_flow(self._spec(), {}, model_factory=factory, tool_runner=runner)

        assert outcome.status == "ok", outcome.error
        assert asked[0]["tool"]["function"] == "findSimilarComplaint"
        assert asked[0]["arguments"] == {"text": "invoice"}
        call = outcome.trace["nodes"][0]["tool_calls"][0]
        assert call["tool"] == "call_function"
        assert call["ok"] is True
        assert call["function"] == "findSimilarComplaint"

    @pytest.mark.asyncio
    async def test_a_cycle_is_refused_by_the_runner(self):
        from app.services.ontology_manager.logic_tools import call_function

        with pytest.raises(FlowError) as exc:
            await call_function(
                caller_token="t",
                tool={"kind": "call_function", "function": "a"},
                arguments={},
                call_stack=("a",),
            )
        assert "cycle detected" in str(exc.value)


class TestCallFunctionSchema:
    """The target's published input schema becomes the tool's parameters, so the model does not guess."""

    @pytest.mark.asyncio
    async def test_the_resolved_schema_is_what_the_model_is_offered(self):
        offered: dict = {}

        def handler(_messages, info: AgentInfo) -> ModelResponse:
            # The tools the provider actually sees, with the parameters we resolved for the target function.
            offered["tools"] = list(info.model_request_parameters.function_tools or [])
            return ModelResponse(parts=[TextPart(json.dumps({"answer": "42"}))])

        async def runner(_tool: dict, _arguments: dict):
            return {"ok": True}

        async def factory(_model_id: str | None):
            return FunctionModel(handler)

        async def resolver(_api_name: str) -> dict | None:
            return {
                "type": "object",
                "properties": {"portfolio": {"type": "string"}},
                "required": ["portfolio"],
            }

        spec = {
            "nodes": [
                {
                    "id": "n1",
                    "kind": "model",
                    "prompt": "x",
                    "output_schema": SCHEMA,
                    "tools": [{"kind": "call_function", "function": "startSimulation"}],
                }
            ]
        }
        outcome = await run_flow(
            spec, {}, model_factory=factory, tool_runner=runner, schema_resolver=resolver
        )

        assert outcome.status == "ok"
        assert outcome.status == "ok", outcome.error
        names = [tool.name for tool in offered["tools"]]
        assert "call_startSimulation" in names
        # The target's own input schema is what the model is asked to fill in — not a free-form object.
        schema = next(tool.parameters_json_schema for tool in offered["tools"] if tool.name == "call_startSimulation")
        assert schema["required"] == ["portfolio"]


class TestActionNode:
    """An `action` node composes an edit batch; nothing is applied until an Action calls the function."""

    def _spec(self, **node):
        return {
            "nodes": [
                {"id": "n1", "kind": "model", "prompt": "Summarise", "output_schema": SCHEMA},
                {
                    "id": "n2",
                    "kind": "action",
                    "action_type": "addHolding",
                    "params": {"name": "{{n1.answer}}"},
                    **node,
                },
            ]
        }

    def test_an_action_node_needs_a_type(self):
        errors = validate_flow_spec({"nodes": [{"id": "n1", "kind": "action"}]})
        assert any("action_type is required" in e for e in errors)

    @pytest.mark.asyncio
    async def test_the_action_receives_rendered_params_and_returns_edits(self):
        asked: list[tuple[str, dict]] = []

        async def planner(api_name: str, params: dict) -> list[dict]:
            asked.append((api_name, params))
            return [{"op": "create", "object_type": "Holding", "properties": {"name": params["name"]}}]

        outcome = await run_flow(self._spec(), {}, model_factory=_factory, action_planner=planner)

        assert outcome.status == "ok", outcome.error
        assert asked == [("addHolding", {"name": "42"})]
        assert outcome.output == {
            "edits": [{"op": "create", "object_type": "Holding", "properties": {"name": "42"}}]
        }
        node = outcome.trace["nodes"][1]
        assert node["kind"] == "action"
        assert node["ok"] is True
        assert node["params"] == {"name": "42"}

    @pytest.mark.asyncio
    async def test_an_action_failure_stops_the_flow_and_is_traced(self):
        async def planner(_api_name: str, _params: dict) -> list[dict]:
            raise FlowError("create requires at least one property value in input")

        outcome = await run_flow(self._spec(), {}, model_factory=_factory, action_planner=planner)

        assert outcome.status == "error"
        assert outcome.error is not None and outcome.error.startswith("n2:")
        assert outcome.trace["nodes"][1]["ok"] is False


class TestConditionNode:
    """Branches: the first `when` that holds wins, an empty `when` is the fallback, and the branch's last node answers."""

    def _spec(self, branches, *, when_output="ok"):
        return {
            "nodes": [
                {"id": "n1", "kind": "model", "prompt": "pre", "output_schema": SCHEMA},
                {"id": "c1", "kind": "condition", "branches": branches},
            ]
        }

    def _branch(self, when, text):
        return {
            "when": when,
            "nodes": [{"id": f"b-{text}", "kind": "model", "prompt": text, "output_schema": SCHEMA}],
        }

    def test_only_one_branch_may_be_the_fallback(self):
        errors = validate_flow_spec(
            {
                "nodes": [
                    {
                        "id": "c1",
                        "kind": "condition",
                        "branches": [
                            {"when": "", "nodes": [{"id": "a", "kind": "model", "prompt": "x"}]},
                            {"when": "", "nodes": [{"id": "b", "kind": "model", "prompt": "y"}]},
                        ],
                    }
                ]
            }
        )
        assert any("only one branch may omit" in e for e in errors)

    def test_the_fallback_must_be_last(self):
        # First matching branch wins, so a fallback in the middle would swallow the branches after it.
        errors = validate_flow_spec(
            {
                "nodes": [
                    {
                        "id": "c1",
                        "kind": "condition",
                        "branches": [
                            {"when": "", "nodes": [{"id": "a", "kind": "model", "prompt": "x"}]},
                            {"when": "{{n1.x}}", "nodes": [{"id": "b", "kind": "model", "prompt": "y"}]},
                        ],
                    }
                ]
            }
        )
        assert any("fallback branch must be last" in e for e in errors)

    def test_a_nested_condition_is_refused(self):
        errors = validate_flow_spec(
            {
                "nodes": [
                    {
                        "id": "c1",
                        "kind": "condition",
                        "branches": [
                            {"when": "x", "nodes": [{"id": "c2", "kind": "condition", "branches": []}]}
                        ],
                    }
                ]
            }
        )
        assert any("no nested conditions" in e for e in errors)

    @pytest.mark.asyncio
    async def test_the_matching_branch_runs_and_answers(self):
        prompts: list[str] = []

        def handler(messages, _info: AgentInfo) -> ModelResponse:
            prompts.append(str(messages[-1]))
            return ModelResponse(parts=[TextPart(json.dumps({"answer": "42"}))])

        async def factory(_model_id: str | None):
            return FunctionModel(handler)

        spec = self._spec(
            [
                self._branch("{{input.urgent}}", "urgent path"),
                self._branch("", "normal path"),
            ]
        )
        outcome = await run_flow(spec, {"urgent": "true"}, model_factory=factory)

        assert outcome.status == "ok", outcome.error
        assert any("urgent path" in prompt for prompt in prompts)
        assert not any("normal path" in prompt for prompt in prompts)
        node = outcome.trace["nodes"][1]
        assert node["kind"] == "condition"
        assert node["branch"] == "{{input.urgent}}"
        assert node["output"] == {"answer": "42"}
        assert node["nodes"][0]["id"] == "b-urgent path"

    @pytest.mark.asyncio
    async def test_the_fallback_runs_when_nothing_matches(self):
        prompts: list[str] = []

        def handler(messages, _info: AgentInfo) -> ModelResponse:
            prompts.append(str(messages[-1]))
            return ModelResponse(parts=[TextPart(json.dumps({"answer": "42"}))])

        async def factory(_model_id: str | None):
            return FunctionModel(handler)

        spec = self._spec([self._branch("{{input.urgent}}", "urgent path"), self._branch("", "normal path")])
        outcome = await run_flow(spec, {"urgent": "false"}, model_factory=factory)

        assert outcome.status == "ok"
        assert any("normal path" in prompt for prompt in prompts)
        assert outcome.trace["nodes"][1]["branch"] == "(fallback)"

    @pytest.mark.asyncio
    async def test_no_match_and_no_fallback_is_an_error_naming_the_node(self):
        spec = self._spec([self._branch("{{input.urgent}}", "urgent path")])
        outcome = await run_flow(spec, {"urgent": ""}, model_factory=_factory)

        assert outcome.status == "error"
        assert outcome.error is not None and outcome.error.startswith("c1:")
        assert "no branch matched" in outcome.error

    @pytest.mark.asyncio
    async def test_a_branch_can_edit_the_ontology(self):
        async def planner(api_name: str, params: dict) -> list[dict]:
            return [{"op": "create", "object_type": "Holding", "properties": params}]

        spec = {
            "nodes": [
                {"id": "n1", "kind": "model", "prompt": "pre", "output_schema": SCHEMA},
                {
                    "id": "c1",
                    "kind": "condition",
                    "branches": [
                        {
                            "when": "{{n1.answer}}",
                            "nodes": [
                                {"id": "a1", "kind": "action", "action_type": "addHolding",
                                 "params": {"ts_code": "{{n1.answer}}"}}
                            ],
                        }
                    ],
                },
            ]
        }
        outcome = await run_flow(spec, {}, model_factory=_factory, action_planner=planner)

        assert outcome.status == "ok", outcome.error
        assert outcome.output == {"edits": [{"op": "create", "object_type": "Holding", "properties": {"ts_code": "42"}}]}


class TestLoopNode:
    """A loop maps a list through a body; edits keep their order, values may run concurrently."""

    def _spec(self, **node):
        return {
            "nodes": [
                {
                    "id": "n1",
                    "kind": "model",
                    "prompt": "list them",
                    "output_schema": {
                        "type": "object",
                        "properties": {"items": {"type": "array", "items": {"type": "string"}}},
                        "required": ["items"],
                    },
                },
                {
                    "id": "l1",
                    "kind": "loop",
                    "over": "{{n1.items}}",
                    "as": "item",
                    "nodes": [
                        {"id": "x1", "kind": "model", "prompt": "summarise {{item}}", "output_schema": SCHEMA}
                    ],
                    **node,
                },
            ]
        }

    def test_a_loop_needs_a_list_and_a_body(self):
        errors = validate_flow_spec({"nodes": [{"id": "l1", "kind": "loop"}]})
        assert any("over is required" in e for e in errors)
        assert any("nodes must be a non-empty list" in e for e in errors)

    def test_a_nested_loop_is_refused(self):
        errors = validate_flow_spec(
            {
                "nodes": [
                    {
                        "id": "l1",
                        "kind": "loop",
                        "over": "{{n1.items}}",
                        "nodes": [{"id": "l2", "kind": "loop", "over": "{{x}}", "nodes": []}],
                    }
                ]
            }
        )
        assert any("no nested loops or conditions" in e for e in errors)

    @pytest.mark.asyncio
    async def test_each_item_reaches_the_body_as_the_element_variable(self):
        prompts: list[str] = []

        def handler(messages, _info: AgentInfo) -> ModelResponse:
            text = str(messages[-1])
            prompts.append(text)
            if "list them" in text:
                return ModelResponse(parts=[TextPart(json.dumps({"items": ["alpha", "beta"]}))])
            return ModelResponse(parts=[TextPart(json.dumps({"answer": "42"}))])

        async def factory(_model_id: str | None):
            return FunctionModel(handler)

        outcome = await run_flow(self._spec(), {}, model_factory=factory)

        assert outcome.status == "ok", outcome.error
        body_prompts = [prompt for prompt in prompts if "summarise" in prompt]
        assert any("alpha" in prompt for prompt in body_prompts)
        assert any("beta" in prompt for prompt in body_prompts)
        assert outcome.output == {"items": [{"answer": "42"}, {"answer": "42"}]}
        loop_entry = outcome.trace["nodes"][1]
        assert [row["index"] for row in loop_entry["iterations"]] == [0, 1]

    @pytest.mark.asyncio
    async def test_an_empty_list_produces_no_iterations(self):
        def handler(messages, _info: AgentInfo) -> ModelResponse:
            if "list them" in str(messages[-1]):
                return ModelResponse(parts=[TextPart(json.dumps({"items": []}))])
            return ModelResponse(parts=[TextPart(json.dumps({"answer": "42"}))])

        async def factory(_model_id: str | None):
            return FunctionModel(handler)

        outcome = await run_flow(self._spec(), {}, model_factory=factory)

        assert outcome.status == "ok"
        assert outcome.output == {"items": []}
        assert outcome.trace["nodes"][1]["iterations"] == []

    @pytest.mark.asyncio
    async def test_a_non_list_is_refused_before_any_iteration(self):
        def handler(_messages, _info: AgentInfo) -> ModelResponse:
            return ModelResponse(parts=[TextPart(json.dumps({"items": "not a list"}))])

        async def factory(_model_id: str | None):
            return FunctionModel(handler)

        outcome = await run_flow(self._spec(), {}, model_factory=factory)

        assert outcome.status == "error"
        assert "not a list" in (outcome.error or "")

    @pytest.mark.asyncio
    async def test_edits_from_every_iteration_are_collected_in_order(self):
        seen: list[dict] = []

        async def planner(_api_name: str, params: dict) -> list[dict]:
            seen.append(params)
            return [{"op": "create", "object_type": "Holding", "properties": params}]

        spec = {
            "nodes": [
                {
                    "id": "n1",
                    "kind": "model",
                    "prompt": "list them",
                    "output_schema": {
                        "type": "object",
                        "properties": {"items": {"type": "array", "items": {"type": "string"}}},
                        "required": ["items"],
                    },
                },
                {
                    "id": "l1",
                    "kind": "loop",
                    "over": "{{n1.items}}",
                    "as": "code",
                    "nodes": [
                        {"id": "a1", "kind": "action", "action_type": "addHolding", "params": {"ts_code": "{{code}}"}}
                    ],
                },
            ]
        }

        def handler(messages, _info: AgentInfo) -> ModelResponse:
            if "list them" in str(messages[-1]):
                return ModelResponse(parts=[TextPart(json.dumps({"items": ["AAA", "BBB", "CCC"]}))])
            return ModelResponse(parts=[TextPart(json.dumps({"answer": "42"}))])

        async def factory(_model_id: str | None):
            return FunctionModel(handler)

        outcome = await run_flow(spec, {}, model_factory=factory, action_planner=planner)

        assert outcome.status == "ok", outcome.error
        assert [params["ts_code"] for params in seen] == ["AAA", "BBB", "CCC"]
        assert outcome.output == {
            "edits": [
                {"op": "create", "object_type": "Holding", "properties": {"ts_code": "AAA"}},
                {"op": "create", "object_type": "Holding", "properties": {"ts_code": "BBB"}},
                {"op": "create", "object_type": "Holding", "properties": {"ts_code": "CCC"}},
            ]
        }


class TestFunctionBackedAction:
    """A function-backed Action inside a flow: run the bound function, take its edits, apply nothing."""

    @pytest.mark.asyncio
    async def test_edits_come_from_the_bound_function(self, monkeypatch):
        from types import SimpleNamespace

        from app.services.ontology_manager import execution_service as svc

        action_type = SimpleNamespace(
            api_name="createForecastAdjustment",
            rule_type="function",
            function_id="fn-1",
            function_version=None,
            object_type_id="ot-1",
            parameters=None,
        )

        class FakeDb:
            async def execute(self, _stmt):
                return SimpleNamespace(scalar_one_or_none=lambda: action_type)

            async def get(self, _model, _pk):
                return SimpleNamespace(id="ot-1", name="ForecastAdjustment")

        fn = SimpleNamespace(api_name="capacityCreateAdjustment", source="code")
        ver = SimpleNamespace(id="v1", version=1, flow_spec=None)

        async def resolve(_db, _function_id, *, pinned_version=None):
            return fn, ver

        async def run_ofs(**_kwargs):
            from app.services.ontology_manager.execution_service import ExecutionOutcome

            return ExecutionOutcome(
                status="ok",
                output={"edits": [{"op": "create", "object_type": "ForecastAdjustment", "properties": {}}]},
                error=None,
                duration_ms=5,
            )

        monkeypatch.setattr(svc, "resolve_published_version_for_function", resolve)
        monkeypatch.setattr(svc, "_run_ofs", run_ofs)

        edits = await svc.plan_action_edits(FakeDb(), "createForecastAdjustment", {"cycle": "2026-W46"})

        assert edits == [
            {"op": "create", "object_type": "ForecastAdjustment", "properties": {}}
        ]

    @pytest.mark.asyncio
    async def test_an_action_that_writes_outward_is_refused(self, monkeypatch):
        from types import SimpleNamespace

        from app.services.ontology_manager import execution_service as svc

        action_type = SimpleNamespace(
            api_name="confirmForecastAdjustment",
            rule_type="function",
            function_id="fn-2",
            function_version=None,
            object_type_id="ot-1",
            parameters=None,
        )

        class FakeDb:
            async def execute(self, _stmt):
                return SimpleNamespace(scalar_one_or_none=lambda: action_type)

            async def get(self, _model, _pk):
                return SimpleNamespace(id="ot-1", name="ForecastAdjustment")

        fn = SimpleNamespace(api_name="capacityConfirmAdjustment", source="code")
        ver = SimpleNamespace(id="v2", version=1, flow_spec=None)

        async def resolve(_db, _function_id, *, pinned_version=None):
            return fn, ver

        async def run_ofs(**_kwargs):
            from app.services.ontology_manager.execution_service import ExecutionOutcome

            return ExecutionOutcome(status="ok", output={"applied": True}, error=None, duration_ms=5)

        monkeypatch.setattr(svc, "resolve_published_version_for_function", resolve)
        monkeypatch.setattr(svc, "_run_ofs", run_ofs)

        with pytest.raises(FlowError) as exc:
            await svc.plan_action_edits(FakeDb(), "confirmForecastAdjustment", {})

        assert "writes through an external service" in str(exc.value)

    @pytest.mark.asyncio
    async def test_a_cycle_between_action_functions_is_refused(self, monkeypatch):
        from types import SimpleNamespace

        from app.services.ontology_manager import execution_service as svc

        action_type = SimpleNamespace(
            api_name="addHolding",
            rule_type="function",
            function_id="fn-3",
            function_version=None,
            object_type_id="ot-1",
            parameters=None,
        )

        class FakeDb:
            async def execute(self, _stmt):
                return SimpleNamespace(scalar_one_or_none=lambda: action_type)

            async def get(self, _model, _pk):
                return SimpleNamespace(id="ot-1", name="Holding")

        fn = SimpleNamespace(api_name="loopingFn", source="code")
        ver = SimpleNamespace(id="v3", version=1, flow_spec=None)

        async def resolve(_db, _function_id, *, pinned_version=None):
            return fn, ver

        monkeypatch.setattr(svc, "resolve_published_version_for_function", resolve)

        with pytest.raises(FlowError) as exc:
            await svc.plan_action_edits(
                FakeDb(), "addHolding", {}, call_stack=("loopingFn",)
            )

        assert "cycle detected" in str(exc.value)


class TestReferenceTypes:
    """A parameter that is exactly one reference keeps the referenced type; mixed text renders as text."""

    @pytest.mark.asyncio
    async def test_a_boolean_reference_reaches_the_action_as_a_boolean(self):
        seen: list[dict] = []

        async def planner(_api_name: str, params: dict) -> list[dict]:
            seen.append(params)
            return []

        spec = {
            "nodes": [
                {
                    "id": "n1",
                    "kind": "model",
                    "prompt": "decide",
                    "output_schema": {
                        "type": "object",
                        "properties": {"confirm": {"type": "boolean"}, "note": {"type": "string"}},
                        "required": ["confirm", "note"],
                    },
                },
                {
                    "id": "a1",
                    "kind": "action",
                    "action_type": "addHolding",
                    "params": {
                        "confirm": "{{n1.confirm}}",
                        "note": "why: {{n1.note}}",
                        "label": "{{n1.note}}",
                    },
                },
            ]
        }

        def handler(_messages, _info: AgentInfo) -> ModelResponse:
            return ModelResponse(parts=[TextPart(json.dumps({"confirm": True, "note": "yes"}))])

        async def factory(_model_id: str | None):
            return FunctionModel(handler)

        outcome = await run_flow(spec, {}, model_factory=factory, action_planner=planner)

        assert outcome.status == "ok", outcome.error
        assert seen[0]["confirm"] is True, "a whole reference must keep its type"
        assert seen[0]["note"] == "why: yes"
        assert seen[0]["label"] == "yes"


class TestTransformNode:
    """A transform shapes data deterministically — the block that keeps flows from asking the model everything."""

    def test_a_transform_needs_a_template(self):
        errors = validate_flow_spec({"nodes": [{"id": "t1", "kind": "transform"}]})
        assert any("template must be a non-empty object" in e for e in errors)

    @pytest.mark.asyncio
    async def test_it_renders_the_template_without_calling_a_model(self):
        called = False

        async def factory(_model_id: str | None):
            nonlocal called
            called = True
            return FunctionModel(_handler(json.dumps({"answer": "42"})))

        spec = {
            "nodes": [
                {"id": "n1", "kind": "model", "prompt": "x", "output_schema": SCHEMA},
                {
                    "id": "t1",
                    "kind": "transform",
                    "template": {
                        "title": "Why: {{n1.answer}}",
                        "answer": "{{n1.answer}}",
                        "count": 3,
                        "nested": {"list": ["{{input.q}}", "fixed"]},
                    },
                },
            ]
        }
        outcome = await run_flow(spec, {"q": "life"}, model_factory=factory)

        assert outcome.status == "ok", outcome.error
        assert outcome.output == {
            "title": "Why: 42",
            "answer": "42",
            "count": 3,
            "nested": {"list": ["life", "fixed"]},
        }
        entry = outcome.trace["nodes"][1]
        assert entry["kind"] == "transform"
        assert "usage" not in entry, "a transform spends no tokens"
        # The model ran once, for the first node only.
        assert called is True

    @pytest.mark.asyncio
    async def test_a_transform_can_shape_an_action_parameter_object(self):
        seen: list[dict] = []

        async def planner(_api_name: str, params: dict) -> list[dict]:
            seen.append(params)
            return []

        spec = {
            "nodes": [
                {
                    "id": "n1",
                    "kind": "model",
                    "prompt": "x",
                    "output_schema": {
                        "type": "object",
                        "properties": {"ticker": {"type": "string"}, "why": {"type": "string"}},
                        "required": ["ticker", "why"],
                    },
                },
                {
                    "id": "t1",
                    "kind": "transform",
                    "template": {"ts_code": "{{n1.ticker}}", "note": "[auto] {{n1.why}}"},
                },
                {"id": "a1", "kind": "action", "action_type": "addHolding", "params": {"ts_code": "{{t1.ts_code}}", "note": "{{t1.note}}"}},
            ]
        }

        def handler(_messages, _info: AgentInfo) -> ModelResponse:
            return ModelResponse(parts=[TextPart(json.dumps({"ticker": "TSM", "why": "guidance cut"}))])

        async def factory(_model_id: str | None):
            return FunctionModel(handler)

        outcome = await run_flow(spec, {}, model_factory=factory, action_planner=planner)

        assert outcome.status == "ok", outcome.error
        assert seen[0] == {"ts_code": "TSM", "note": "[auto] guidance cut"}


class TestObjectInputs:
    """An object input names an object type, so the run panel can offer real instances instead of a blank JSON box."""

    def test_an_object_input_must_name_its_type(self):
        errors = validate_flow_spec(
            {"nodes": [{"id": "n1", "kind": "model", "prompt": "x"}], "inputs": [{"name": "c", "type": "object"}]}
        )
        assert errors == ["inputs[0].object_type is required for an 'object' input"]

    def test_the_type_is_not_allowed_on_a_primitive_input(self):
        errors = validate_flow_spec(
            {
                "nodes": [{"id": "n1", "kind": "model", "prompt": "x"}],
                "inputs": [{"name": "c", "type": "string", "object_type": "Customer"}],
            }
        )
        assert errors == [
            "inputs[0].object_type only applies to an 'object' or 'object_set' input"
        ]

    @pytest.mark.asyncio
    async def test_the_prompt_reads_the_instance_by_path(self):
        spec = {
            "inputs": [{"name": "customer", "type": "object", "object_type": "Customer"}],
            "nodes": [
                {
                    "id": "n1",
                    "kind": "model",
                    "prompt": "Customer {{input.customer.name}} is on plan {{input.customer.plan}}",
                    "output_schema": SCHEMA,
                }
            ],
        }
        outcome = await run_flow(
            spec, {"customer": {"name": "Ada", "plan": "pro"}}, model_factory=_factory
        )

        assert outcome.status == "ok", outcome.error
        assert outcome.trace["nodes"][0]["prompt_sent"] == "Customer Ada is on plan pro"


class TestApplyActionTool:
    """`apply_action`: the model proposes, the flow composes the batch, nothing is written."""

    def _spec(self, **tool):
        return {
            "nodes": [
                {
                    "id": "n1",
                    "kind": "model",
                    "prompt": "Open a holding",
                    "tools": [{"kind": "apply_action", "action_type": "addHolding", **tool}],
                }
            ]
        }

    def test_the_action_type_is_required(self):
        errors = validate_flow_spec(
            {"nodes": [{"id": "n1", "kind": "model", "prompt": "x", "tools": [{"kind": "apply_action"}]}]}
        )
        assert any("action_type is required" in e for e in errors)

    @pytest.mark.asyncio
    async def test_the_model_proposes_and_the_edits_come_out_with_the_output(self):
        composed: list[tuple[str, dict]] = []
        turns = {"n": 0}

        async def runner(tool: dict, arguments: dict):
            composed.append((tool["action_type"], arguments))
            return [{"op": "create", "object_type": "Holding", "properties": arguments}]

        def handler(_messages, _info: AgentInfo) -> ModelResponse:
            turns["n"] += 1
            if turns["n"] == 1:
                return ModelResponse(
                    parts=[ToolCallPart(tool_name="apply_addHolding", args={"ts_code": "TSM"})]
                )
            return ModelResponse(parts=[TextPart('{"edits": []}')])

        async def factory(_model_id: str | None):
            return FunctionModel(handler)

        outcome = await run_flow(self._spec(), {}, model_factory=factory, tool_runner=runner)

        assert outcome.status == "ok", outcome.error
        assert composed == [("addHolding", {"ts_code": "TSM"})]
        call = outcome.trace["nodes"][0]["tool_calls"][0]
        assert call["tool"] == "apply_action"
        assert call["edits"] == 1
        # The model sees the composed batch (it can reason about it), and nothing was written by us.
        assert outcome.output is not None

    @pytest.mark.asyncio
    async def test_the_tool_describes_itself_from_the_actions_parameters(self):
        offered: dict = {}

        def handler(_messages, info: AgentInfo) -> ModelResponse:
            offered["tools"] = list(info.model_request_parameters.function_tools or [])
            return ModelResponse(parts=[TextPart('{"edits": []}')])

        async def factory(_model_id: str | None):
            return FunctionModel(handler)

        async def runner(_tool: dict, _arguments: dict):
            return []

        async def action_schema(_api_name: str):
            return {
                "type": "object",
                "properties": {"ts_code": {"type": "string"}, "note": {"type": "string"}},
                "required": [],
            }

        outcome = await run_flow(
            self._spec(),
            {},
            model_factory=factory,
            tool_runner=runner,
            action_schema_resolver=action_schema,
        )

        assert outcome.status == "ok", outcome.error
        names = [tool.name for tool in offered["tools"]]
        assert "apply_addHolding" in names
        schema = next(t.parameters_json_schema for t in offered["tools"] if t.name == "apply_addHolding")
        assert sorted(schema["properties"]) == ["note", "ts_code"]


class TestCalculatorTool:
    """A calculator the model can call: no configuration, and arithmetic that is exact rather than plausible."""

    def _spec(self):
        return {
            "nodes": [
                {
                    "id": "n1",
                    "kind": "model",
                    "prompt": "What is the annual growth?",
                    "tools": [{"kind": "calculator"}],
                }
            ]
        }

    def test_a_calculator_takes_no_configuration(self):
        assert validate_flow_spec(self._spec()) == []

    @pytest.mark.asyncio
    async def test_the_model_computes_exactly_and_the_call_is_traced(self):
        turns = {"n": 0}
        tool_return: list[str] = []

        def handler(messages, _info: AgentInfo) -> ModelResponse:
            turns["n"] += 1
            if turns["n"] == 1:
                return ModelResponse(
                    parts=[ToolCallPart(tool_name="calculator", args={"expression": "(1 + 0.03) ** 12 - 1"})]
                )
            tool_return.append(str(messages[-1]))
            return ModelResponse(parts=[TextPart('{"edits": []}')])

        async def factory(_model_id: str | None):
            return FunctionModel(handler)

        async def runner(_tool: dict, _arguments: dict):
            raise AssertionError("the calculator runs in-process; it needs no runner")

        outcome = await run_flow(self._spec(), {}, model_factory=factory, tool_runner=runner)

        assert outcome.status == "ok", outcome.error
        call = outcome.trace["nodes"][0]["tool_calls"][0]
        assert call["tool"] == "calculator"
        assert call["ok"] is True
        assert call["result"] == pytest.approx(0.42576, rel=1e-4)
        assert "0.42576" in "".join(tool_return)

    @pytest.mark.asyncio
    async def test_a_bad_expression_comes_back_as_the_tools_answer(self):
        turns = {"n": 0}

        def handler(messages, _info: AgentInfo) -> ModelResponse:
            turns["n"] += 1
            if turns["n"] == 1:
                return ModelResponse(parts=[ToolCallPart(tool_name="calculator", args={"expression": "1 / 0"})])
            return ModelResponse(parts=[TextPart('{"edits": []}')])

        async def factory(_model_id: str | None):
            return FunctionModel(handler)

        outcome = await run_flow(self._spec(), {}, model_factory=factory)

        assert outcome.status == "ok", outcome.error
        call = outcome.trace["nodes"][0]["tool_calls"][0]
        assert call["ok"] is False
        assert "division by zero" in call["error"]


class TestLoopFailures:
    """A failing iteration must not cancel the others, and what the others did must still be visible."""

    async def _run(self, fail_index: int):
        spec = {
            "nodes": [
                {
                    "id": "l1",
                    "kind": "loop",
                    "over": '["a", "b", "c"]',
                    "as": "item",
                    "concurrency": 3,
                    "nodes": [
                        {"id": "x1", "kind": "model", "prompt": "say {{item}}", "output_schema": SCHEMA}
                    ],
                }
            ]
        }
        seen: list[str] = []

        def handler(messages, _info: AgentInfo) -> ModelResponse:
            text = str(messages[-1])
            seen.append(text)
            if f"say {'abc'[fail_index]}" in text:
                # A schema-shaped answer that cannot be produced forces a node failure.
                return ModelResponse(parts=[TextPart("not json at all")])
            return ModelResponse(parts=[TextPart(json.dumps({"answer": "42"}))])

        async def factory(_model_id: str | None):
            return FunctionModel(handler)

        outcome = await run_flow(spec, {}, model_factory=factory)
        return outcome, seen

    @pytest.mark.asyncio
    async def test_every_iteration_runs_even_though_one_fails(self):
        outcome, seen = await self._run(fail_index=0)

        # All three prompts were sent: the failure did not cancel the others mid-flight.
        assert sum(1 for text in seen if "say " in text) == 3
        assert outcome.status == "error"
        assert "iteration 0" in (outcome.error or "")

    @pytest.mark.asyncio
    async def test_the_trace_keeps_what_the_other_iterations_did(self):
        outcome, _ = await self._run(fail_index=1)

        loop_entry = outcome.trace["nodes"][0]
        assert [row["index"] for row in loop_entry["iterations"]] == [0, 1, 2]
        assert [row["ok"] for row in loop_entry["iterations"]] == [True, False, True]
        assert loop_entry["iterations"][0]["output"] == {"answer": "42"}


class TestOutputReference:
    def test_an_output_that_names_no_node_is_refused(self):
        # Before this, a typo fell back to the last node: the answer changed source and nothing said so.
        errors = validate_flow_spec(
            {"nodes": [{"id": "n1", "kind": "model", "prompt": "x"}], "output": "{{n9}}"}
        )
        assert errors == ["flow_spec.output references 'n9', which is not a node id"]

    def test_a_valid_output_reference_passes(self):
        assert validate_flow_spec({"nodes": [{"id": "n1", "kind": "model", "prompt": "x"}], "output": "{{n1}}"}) == []


class TestDuplicateTools:
    """Two tools with the same name cannot both be offered; caught where they are declared, not at Agent construction."""

    def test_the_same_tool_twice_is_refused(self):
        errors = validate_flow_spec(
            {
                "nodes": [
                    {
                        "id": "n1",
                        "kind": "model",
                        "prompt": "x",
                        "tools": [{"kind": "calculator"}, {"kind": "calculator"}],
                    }
                ]
            }
        )
        assert errors == ["nodes[0].tools[1]: duplicate tool 'calculator' (tools 1 and 2)"]

    def test_two_targets_of_the_same_kind_are_fine(self):
        assert (
            validate_flow_spec(
                {
                    "nodes": [
                        {
                            "id": "n1",
                            "kind": "model",
                            "prompt": "x",
                            "tools": [
                                {"kind": "query_objects", "object_type": "Holding"},
                                {"kind": "query_objects", "object_type": "Portfolio"},
                            ],
                        }
                    ]
                }
            )
            == []
        )


class TestUnexpectedFailures:
    """An exception nobody predicted fails the node and keeps the trace — it does not escape the run."""

    @pytest.mark.asyncio
    async def test_a_resolver_bug_is_a_node_failure_not_an_unhandled_error(self):
        async def exploding_factory(_model_id: str | None):
            raise RuntimeError("provider registry is down")

        outcome = await run_flow(_spec(), {"q": "x"}, model_factory=exploding_factory)

        assert outcome.status == "error"
        assert outcome.error is not None and outcome.error.startswith("n1:")
        assert "RuntimeError" in outcome.error
        assert outcome.trace["nodes"][0]["ok"] is False
        assert "provider registry is down" in outcome.trace["nodes"][0]["error"]

    @pytest.mark.asyncio
    async def test_a_tool_runner_bug_does_not_escape_either(self):
        async def runner(_tool: dict, _arguments: dict):
            raise KeyError("rows")

        turns = {"n": 0}

        def handler(_messages, _info: AgentInfo) -> ModelResponse:
            turns["n"] += 1
            if turns["n"] == 1:
                return ModelResponse(
                    parts=[ToolCallPart(tool_name="query_objects_Thing", args={"search": ""})]
                )
            return ModelResponse(parts=[TextPart(json.dumps({"answer": "42"}))])

        async def factory(_model_id: str | None):
            return FunctionModel(handler)

        spec = {
            "nodes": [
                {
                    "id": "n1",
                    "kind": "model",
                    "prompt": "x",
                    "output_schema": SCHEMA,
                    "tools": [{"kind": "query_objects", "object_type": "Thing"}],
                }
            ]
        }
        outcome = await run_flow(spec, {}, model_factory=factory, tool_runner=runner)

        assert outcome.status == "error"
        node = outcome.trace["nodes"][0]
        assert node["ok"] is False
        # The trace says which tool was asked, even though the failure was a bug rather than a refusal.
        call = next(call for call in node["tool_calls"] if call["tool"] == "query_objects")
        assert call["ok"] is False
        assert "unexpected KeyError" in call["error"]


class TestObjectSetInputs:
    """An object-set input is a list of records from one object type: the prompt reads it as a JSON array."""

    def test_a_set_input_must_name_its_type(self):
        errors = validate_flow_spec(
            {"nodes": [{"id": "n1", "kind": "model", "prompt": "x"}], "inputs": [{"name": "s", "type": "object_set"}]}
        )
        assert errors == ["inputs[0].object_type is required for an 'object_set' input"]

    @pytest.mark.asyncio
    async def test_a_list_reaches_the_prompt_and_a_single_record_does_not(self):
        spec = {
            "inputs": [{"name": "holdings", "type": "object_set", "object_type": "Holding"}],
            "nodes": [
                {"id": "n1", "kind": "model", "prompt": "Holdings: {{input.holdings}}", "output_schema": SCHEMA}
            ],
        }
        ok = await run_flow(
            spec, {"holdings": [{"ts_code": "AAA"}, {"ts_code": "BBB"}]}, model_factory=_factory
        )
        assert ok.status == "ok", ok.error
        assert '"ts_code": "AAA"' in ok.trace["nodes"][0]["prompt_sent"]

        wrong = await run_flow(spec, {"holdings": {"ts_code": "AAA"}}, model_factory=_factory)
        assert wrong.status == "error"
        assert "expected object_set but got dict" in (wrong.error or "")


class TestRequiredInputs:
    """A blank required field must stop the run: an empty-string contract check is what let a vacuous answer through."""

    @pytest.mark.asyncio
    async def test_an_empty_string_counts_as_missing(self):
        spec = {"inputs": [{"name": "note", "type": "string"}], **_spec()}
        outcome = await run_flow(spec, {"note": "   "}, model_factory=_factory)

        assert outcome.status == "error"
        assert outcome.error == "input 'note' is required"

    @pytest.mark.asyncio
    async def test_an_optional_input_may_be_blank(self):
        spec = {
            "inputs": [{"name": "note", "type": "string"}, {"name": "weeks", "type": "number", "required": False}],
            **_spec(),
        }
        outcome = await run_flow(spec, {"note": "x", "weeks": ""}, model_factory=_factory)

        assert outcome.status == "ok", outcome.error

    @pytest.mark.asyncio
    async def test_zero_and_false_are_values_not_blanks(self):
        spec = {
            "inputs": [{"name": "n", "type": "integer"}, {"name": "flag", "type": "boolean"}],
            **_spec(),
        }
        outcome = await run_flow(spec, {"n": 0, "flag": False}, model_factory=_factory)

        assert outcome.status == "ok", outcome.error

    def test_required_must_be_boolean_when_present(self):
        errors = validate_flow_spec(
            {"nodes": [{"id": "n1", "kind": "model", "prompt": "x"}],
             "inputs": [{"name": "a", "type": "string", "required": "yes"}]}
        )
        assert errors == ["inputs[0].required must be true or false"]
