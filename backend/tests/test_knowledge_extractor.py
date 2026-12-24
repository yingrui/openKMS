"""Pure-function tests for Knowledge Extractor: chunking, quote location, mapping, schemas and checks."""

from __future__ import annotations

from types import SimpleNamespace

from app.services.knowledge_extractor.checks import (
    _value_matches_type,
    evaluate_filter_value,
    has_blocking_issue,
)
from app.services.knowledge_extractor.merge import merge_properties
from app.services.knowledge_extractor.text import locate_quote, split_markdown
from app.services.knowledge_extractor.mapping import (
    action_param_schema,
    build_type_output_schema,
    type_call_plan,
    validate_mapping,
)


def _ot(id_: str, name: str, *, props: list[dict] | None = None, keys=None, dataset_id=None, display=None):
    return SimpleNamespace(
        id=id_,
        name=name,
        api_name=name,
        description=None,
        display_property=display,
        properties=props
        or [
            {"name": "code", "type": "string"},
            {"name": "title", "type": "string"},
            {"name": "amount", "type": "number"},
        ],
        key_properties=keys if keys is not None else ["code"],
        dataset_id=dataset_id,
        neo4j_label=name,
    )


def _lt(id_: str, name: str, src: str, tgt: str):
    return SimpleNamespace(
        id=id_,
        name=name,
        api_name=name,
        source_object_type_id=src,
        target_object_type_id=tgt,
        cardinality="many-to-one",
        dataset_id=None,
    )


def _at(id_: str, name: str, ot_id: str, *, rule_type="object_modify", parameters=None):
    return SimpleNamespace(
        id=id_,
        api_name=name,
        display_name=name,
        object_type_id=ot_id,
        rule_type=rule_type,
        parameters=parameters or {"fields": ["status"]},
        function_id=None,
        function_version=None,
    )


def test_split_markdown_keeps_offsets_and_splits_long_sections():
    md = "# A\n" + ("x" * 50) + "\n\n" + ("y" * 50) + "\n# B\nshort\n"
    chunks = split_markdown(md, max_chars=60, overlap=10)
    assert len(chunks) >= 2
    for chunk in chunks:
        assert md[chunk["start"] : chunk["end"]] == chunk["text"]
    assert any("# B" in c["text"] for c in chunks)


def test_locate_quote_finds_exact_and_whitespace_variants():
    md = "甲方公司   与乙方\n签署合同。"
    assert locate_quote(md, "签署合同") == (md.index("签署合同"), md.index("签署合同") + 4)
    located = locate_quote(md, "甲方公司 与乙方 签署合同")
    assert located is not None
    assert md[located[0] : located[0] + 4] == "甲方公司"
    assert locate_quote(md, "不存在的句子") is None


def test_validate_mapping_accepts_a_complete_mapping_and_reports_field_paths():
    contract = _ot("ot_contract", "Contract", keys=["code"])
    party = _ot("ot_party", "Party", keys=["code"])
    lt = _lt("lt_party", "hasParty", "ot_contract", "ot_party")
    action = _at("at_status", "updateStatus", "ot_contract")
    mapping = {
        "objects": [
            {
                "object_type_id": "ot_party",
                "create": True,
                "properties": {"code": {"from": "text"}, "title": {"from": "text"}},
            },
            {
                "object_type_id": "ot_contract",
                "create": True,
                "properties": {
                    "code": {"from": "text"},
                    "title": {"from": "text"},
                    "amount": {"from": "constant", "value": 1},
                },
            },
        ],
        "links": [
            {
                "link_type_id": "lt_party",
                "source": {"from": "candidate"},
                "target": {"from": "candidate"},
            }
        ],
        "actions": [
            {
                "action_type_id": "at_status",
                "target": {"from": "match", "key_property": "code"},
                "params": {"status": {"from": "text"}},
            }
        ],
    }
    ctx = {
        "object_types": {"ot_contract": contract, "ot_party": party},
        "link_types": {"lt_party": lt},
        "actions": {"at_status": action},
        "action_schemas": {"at_status": {"type": "object", "properties": {"status": {"type": "string"}}}},
    }
    assert validate_mapping(mapping, **ctx) == []

    broken = {
        **mapping,
        "objects": [
            {"object_type_id": "ot_contract", "create": True, "properties": {"nope": {"from": "text"}}}
        ],
    }
    errors = validate_mapping(broken, **ctx)
    assert any("nope" in e for e in errors)
    assert any("properties[code] must come from" in e for e in errors)


def test_dataset_backed_object_cannot_create_directly():
    ot = _ot("ot_dataset", "DatasetType", keys=["code"], dataset_id="ds1")
    mapping = {
        "objects": [
            {"object_type_id": "ot_dataset", "create": True, "properties": {"code": {"from": "text"}}}
        ]
    }
    errors = validate_mapping(
        mapping,
        object_types={"ot_dataset": ot},
        link_types={},
        actions={},
        action_schemas={},
    )
    assert any("dataset-backed" in e for e in errors)


def test_output_schema_is_per_type_and_has_explicit_link_and_action_discriminators():
    contract = _ot("ot_contract", "Contract", keys=["code"])
    party = _ot("ot_party", "Party", keys=["code"])
    lt = _lt("lt_party", "hasParty", "ot_contract", "ot_party")
    action = _at("at_status", "updateStatus", "ot_contract")
    mapping = {
        "objects": [
            {"object_type_id": "ot_contract", "create": True, "properties": {"code": {"from": "text"}}},
            {"object_type_id": "ot_party", "create": True, "properties": {"code": {"from": "text"}}},
        ],
        "links": [
            {
                "link_type_id": "lt_party",
                "source": {"from": "candidate"},
                "target": {"from": "candidate"},
            }
        ],
        "actions": [
            {
                "action_type_id": "at_status",
                "target": {"from": "match"},
                "params": {"status": {"from": "text"}},
            }
        ],
    }
    ctx = {
        "object_types": {"ot_contract": contract, "ot_party": party},
        "link_types": {"lt_party": lt},
        "actions": {"at_status": action},
        "action_schemas": {"at_status": {"type": "object", "properties": {"status": {"type": "string"}}}},
    }
    assert type_call_plan(mapping, {"at_status": action}) == ["ot_contract", "ot_party"]
    contract_schema = build_type_output_schema(mapping, "ot_contract", **ctx)
    assert "objects" in contract_schema["properties"]
    assert "links" in contract_schema["properties"]
    assert contract_schema["properties"]["links"]["items"]["properties"]["link_type"]["enum"] == ["hasParty"]
    assert "actions" in contract_schema["properties"]
    assert (
        contract_schema["properties"]["actions"]["items"]["properties"]["action_type"]["enum"]
        == ["updateStatus"]
    )
    party_schema = build_type_output_schema(mapping, "ot_party", **ctx)
    assert "links" not in party_schema["properties"]
    assert "actions" not in party_schema["properties"]


def test_action_param_schema_drops_object_id_and_keeps_fields():
    ot = _ot("ot_contract", "Contract", keys=["code"])
    action = _at("at_status", "updateStatus", "ot_contract")
    schema = action_param_schema(action, ot, None)
    assert "status" in schema["properties"]
    assert "object_id" not in schema["properties"]


def test_merge_properties_records_conflicts_and_fills_gaps():
    props: dict = {"title": "A"}
    conflicts = merge_properties(props, {"title": "B", "amount": 2})
    assert props == {"title": "A", "amount": 2}
    assert conflicts and conflicts[0]["property"] == "title"


def test_value_type_check_rejects_bool_as_number():
    assert _value_matches_type(3, "number")
    assert not _value_matches_type(True, "number")
    assert _value_matches_type("x", "string")


def test_evaluate_filter_value_handles_criteria():
    assert evaluate_filter_value({"status": "draft"}, "status:eq:draft") is True
    assert evaluate_filter_value({"status": "active"}, "status:eq:draft") is False
    assert evaluate_filter_value({"status": None}, "status:is_null") is True
    assert evaluate_filter_value({"status": "x"}, "status:contains:dumm") is False


def test_blocking_issue_filters_non_blocking_checks():
    checks = [
        {"rule": "key", "ok": False, "message": "matched existing"},
        {"rule": "evidence", "ok": False, "message": "not found"},
    ]
    blocking = has_blocking_issue(checks)
    assert [c["rule"] for c in blocking] == ["evidence"]
