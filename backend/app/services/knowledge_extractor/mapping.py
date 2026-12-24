"""Mapping validation, extraction schemas and lookup resolution for Knowledge Extractor.

A mapping declares what to extract from a channel: object mappings (create instances), link mappings (between
objects) and action mappings (a Create/Update Action on an object). The model sees a per-object-type JSON schema
derived from the mapping and returns values + quotes; it never returns existing object ids — the server aligns those
by key/display/search (see `find_existing_matches`).
"""

from __future__ import annotations

from typing import Any

from app.models.link_type import LinkType
from app.models.object_type import ObjectType
from app.models.ontology_function import OntologyActionType
from app.services.ontology_manager.builtin_action_service import input_schema_for_action

PROPERTY_FORMS = frozenset({"text", "constant", "metadata", "manual"})
LINK_ENDPOINT_FORMS = frozenset({"candidate", "match", "metadata"})
ACTION_TARGET_FORMS = frozenset({"match", "candidate", "metadata"})


def object_type_properties(ot: ObjectType) -> dict[str, dict]:
    out: dict[str, dict] = {}
    for prop in ot.properties or []:
        if isinstance(prop, dict) and prop.get("name"):
            out[str(prop["name"])] = prop
    return out


def object_key_properties(ot: ObjectType) -> list[str]:
    return [str(k).strip() for k in (getattr(ot, "key_properties", None) or []) if str(k).strip()]


def json_type_for(prop_type: str | None) -> str:
    return {
        "number": "number",
        "integer": "integer",
        "boolean": "boolean",
    }.get(str(prop_type or "string").lower(), "string")


def action_param_schema(
    action: OntologyActionType, ot: ObjectType, function_input_schema: dict | None
) -> dict[str, Any]:
    """The Action's input schema minus the target pointer, which the mapping supplies separately."""
    raw = (
        input_schema_for_action(action, ot)
        if action.rule_type in ("object_create", "object_modify", "object_delete")
        else (function_input_schema if isinstance(function_input_schema, dict) else {})
    )
    schema = dict(raw or {})
    props = dict(schema.get("properties") or {})
    props.pop("object_id", None)
    schema["properties"] = props
    required = [r for r in (schema.get("required") or []) if r != "object_id"]
    if required:
        schema["required"] = required
    else:
        schema.pop("required", None)
    return schema


def link_kind_key(lt: LinkType) -> str:
    return str(lt.api_name or lt.name)


def action_kind_key(action: OntologyActionType) -> str:
    return str(action.api_name or action.display_name)


def _validate_source_spec(spec: object, where: str, *, allowed: frozenset[str], errors: list[str]) -> None:
    if not isinstance(spec, dict):
        errors.append(f"{where} must be an object with `from`")
        return
    origin = spec.get("from")
    if origin not in allowed:
        errors.append(f"{where}.from '{origin}' must be one of {', '.join(sorted(allowed))}")
        return
    if origin == "metadata" and not str(spec.get("field") or "").strip():
        errors.append(f"{where}.field is required when from=metadata")
    if origin == "constant" and "value" not in spec:
        errors.append(f"{where}.value is required when from=constant")


def _link_owner_type(mapping: dict, lt: LinkType) -> str | None:
    for lm in mapping.get("links") or []:
        if not isinstance(lm, dict) or lm.get("link_type_id") != lt.id:
            continue
        source = lm.get("source") or {}
        target = lm.get("target") or {}
        if isinstance(source, dict) and source.get("from") == "candidate":
            return lt.source_object_type_id
        if isinstance(target, dict) and target.get("from") == "candidate":
            return lt.target_object_type_id
    return None


def type_call_plan(mapping: dict, actions_by_id: dict[str, OntologyActionType]) -> list[str]:
    """Which object types get their own model call: mapped object types + action-only target types."""
    types: list[str] = []
    for om in mapping.get("objects") or []:
        if isinstance(om, dict):
            tid = str(om.get("object_type_id") or "")
            if tid and tid not in types:
                types.append(tid)
    for am in mapping.get("actions") or []:
        if not isinstance(am, dict):
            continue
        action = actions_by_id.get(str(am.get("action_type_id") or ""))
        if action and action.object_type_id not in types:
            types.append(action.object_type_id)
    return types


def links_for_type(
    mapping: dict, type_id: str, link_types_by_id: dict[str, LinkType]
) -> list[dict]:
    out: list[dict] = []
    for lm in mapping.get("links") or []:
        if not isinstance(lm, dict):
            continue
        lt = link_types_by_id.get(str(lm.get("link_type_id") or ""))
        if not lt:
            continue
        if _link_owner_type({**mapping, "links": [lm]}, lt) == type_id:
            out.append(lm)
    return out


def actions_for_type(mapping: dict, type_id: str, actions_by_id: dict[str, OntologyActionType]) -> list[dict]:
    out: list[dict] = []
    for am in mapping.get("actions") or []:
        if not isinstance(am, dict):
            continue
        action = actions_by_id.get(str(am.get("action_type_id") or ""))
        if action and action.object_type_id == type_id:
            out.append(am)
    return out


def _validate_objects(
    objects: list[Any],
    object_types: dict[str, ObjectType],
    errors: list[str],
) -> set[str]:
    mapped_types: set[str] = set()
    for i, om in enumerate(objects):
        where = f"objects[{i}]"
        if not isinstance(om, dict):
            errors.append(f"{where} must be an object")
            continue
        tid = str(om.get("object_type_id") or "").strip()
        if not tid:
            errors.append(f"{where}.object_type_id is required")
            continue
        ot = object_types.get(tid)
        if not ot:
            errors.append(f"{where}.object_type_id '{tid}' does not exist")
            continue
        if tid in mapped_types:
            errors.append(f"{where}.object_type_id '{tid}' is mapped twice")
            continue
        mapped_types.add(tid)
        if bool(om.get("create", True)) and getattr(ot, "dataset_id", None):
            errors.append(
                f"{where}.create cannot be true: '{ot.name}' is dataset-backed — use a Create Action instead"
            )
        props = om.get("properties")
        if not isinstance(props, dict) or not props:
            errors.append(f"{where}.properties must map at least one property")
            continue
        declared = object_type_properties(ot)
        for prop_name, spec in props.items():
            pwhere = f"{where}.properties[{prop_name}]"
            if prop_name not in declared:
                errors.append(f"{pwhere} is not a property of object type '{ot.name}'")
                continue
            _validate_source_spec(spec, pwhere, allowed=PROPERTY_FORMS, errors=errors)
        key_props = object_key_properties(ot)
        if key_props:
            for kp in key_props:
                spec = props.get(kp)
                origin = spec.get("from") if isinstance(spec, dict) else None
                if origin not in ("text", "metadata", "constant"):
                    errors.append(
                        f"{where}.properties[{kp}] must come from text/metadata/constant: '{ot.name}' "
                        f"aligns by key ({', '.join(key_props)})"
                    )
    return mapped_types


def _validate_links(
    links: list[Any],
    link_types: dict[str, LinkType],
    mapped_types: set[str],
    errors: list[str],
) -> None:
    for i, lm in enumerate(links):
        where = f"links[{i}]"
        if not isinstance(lm, dict):
            errors.append(f"{where} must be an object")
            continue
        ltid = str(lm.get("link_type_id") or "").strip()
        lt = link_types.get(ltid)
        if not lt:
            errors.append(f"{where}.link_type_id '{ltid}' does not exist")
            continue
        source = lm.get("source")
        target = lm.get("target")
        _validate_source_spec(source, f"{where}.source", allowed=LINK_ENDPOINT_FORMS, errors=errors)
        _validate_source_spec(target, f"{where}.target", allowed=LINK_ENDPOINT_FORMS, errors=errors)
        origins = {spec.get("from") for spec in (source, target) if isinstance(spec, dict)}
        if "candidate" not in origins:
            errors.append(f"{where} needs at least one endpoint from=candidate")
        elif isinstance(source, dict) and source.get("from") == "candidate":
            if lt.source_object_type_id not in mapped_types:
                errors.append(
                    f"{where}.source from=candidate needs object type '{lt.source_object_type_id}' in objects"
                )
        elif isinstance(target, dict) and target.get("from") == "candidate":
            if lt.target_object_type_id not in mapped_types:
                errors.append(
                    f"{where}.target from=candidate needs object type '{lt.target_object_type_id}' in objects"
                )


def _validate_actions(
    action_list: list[Any],
    object_types: dict[str, ObjectType],
    actions: dict[str, OntologyActionType],
    action_schemas: dict[str, dict[str, Any]],
    mapped_types: set[str],
    errors: list[str],
) -> None:
    for i, am in enumerate(action_list):
        where = f"actions[{i}]"
        if not isinstance(am, dict):
            errors.append(f"{where} must be an object")
            continue
        atid = str(am.get("action_type_id") or "").strip()
        action = actions.get(atid)
        if not action:
            errors.append(f"{where}.action_type_id '{atid}' does not exist")
            continue
        ot = object_types.get(action.object_type_id)
        if not ot:
            errors.append(f"{where}: action type '{action.display_name}' has no object type")
            continue
        target = am.get("target")
        if action.rule_type == "object_create":
            if target:
                errors.append(f"{where}.target must be empty for an object_create action")
        else:
            _validate_source_spec(target, f"{where}.target", allowed=ACTION_TARGET_FORMS, errors=errors)
            if isinstance(target, dict):
                if target.get("from") == "candidate" and ot.id not in mapped_types:
                    errors.append(f"{where}.target from=candidate needs object type '{ot.name}' in objects")
                if target.get("from") == "match":
                    kp = str(target.get("key_property") or "").strip()
                    if kp and kp not in object_type_properties(ot):
                        errors.append(f"{where}.target.key_property '{kp}' is not a property of '{ot.name}'")
        params = am.get("params")
        if not isinstance(params, dict) or not params:
            errors.append(f"{where}.params must map at least one parameter")
            continue
        schema = action_schemas.get(atid) or {}
        known = set((schema.get("properties") or {}).keys())
        for pname, spec in params.items():
            pwhere = f"{where}.params[{pname}]"
            if known and pname not in known:
                errors.append(f"{pwhere} is not an input of action type '{action.display_name}'")
                continue
            _validate_source_spec(spec, pwhere, allowed=PROPERTY_FORMS, errors=errors)


def validate_mapping(
    mapping: object,
    *,
    object_types: dict[str, ObjectType],
    link_types: dict[str, LinkType],
    actions: dict[str, OntologyActionType],
    action_schemas: dict[str, dict[str, Any]] | None = None,
) -> list[str]:
    """Structural + referential validation. Returns human-readable errors with field paths."""
    if not isinstance(mapping, dict):
        return ["mapping must be an object"]
    errors: list[str] = []
    for key in ("objects", "links", "actions"):
        if key in mapping and not isinstance(mapping.get(key), list):
            errors.append(f"mapping.{key} must be a list")
    objects = mapping.get("objects") if isinstance(mapping.get("objects"), list) else []
    links = mapping.get("links") if isinstance(mapping.get("links"), list) else []
    action_list = mapping.get("actions") if isinstance(mapping.get("actions"), list) else []
    mapped_types = _validate_objects(objects, object_types, errors)
    _validate_links(links, link_types, mapped_types, errors)
    _validate_actions(
        action_list, object_types, actions, action_schemas or {}, mapped_types, errors
    )
    return errors


def _object_output_schema(object_mapping: dict[str, Any], ot: ObjectType) -> dict[str, Any]:
    declared = object_type_properties(ot)
    prop_schema: dict[str, Any] = {}
    for name in (object_mapping.get("properties") or {}).keys():
        prop = declared.get(name) or {}
        prop_schema[name] = {"type": json_type_for(prop.get("type"))}
    return {
        "type": "array",
        "items": {
            "type": "object",
            "properties": {
                "ref": {"type": "string"},
                "properties": {"type": "object", "properties": prop_schema},
                "quote": {"type": "string"},
            },
            "required": ["ref", "properties", "quote"],
        },
    }


def _link_output_schema(
    mapping: dict[str, Any], type_id: str, link_types: dict[str, LinkType]
) -> dict[str, Any] | None:
    own_links = links_for_type(mapping, type_id, link_types)
    if not own_links:
        return None
    link_names: list[str] = []
    link_details: list[dict[str, Any]] = []
    for lm in own_links:
        lt = link_types[str(lm.get("link_type_id"))]
        key = link_kind_key(lt)
        link_names.append(key)
        link_details.append(
            {
                "link_type": key,
                "source": (lm.get("source") or {}).get("from"),
                "target": (lm.get("target") or {}).get("from"),
            }
        )
    return {
        "type": "array",
        "items": {
            "type": "object",
            "properties": {
                "link_type": {"type": "string", "enum": link_names},
                "source_ref": {"type": "string"},
                "source_lookup": {"type": "object", "additionalProperties": {"type": "string"}},
                "target_ref": {"type": "string"},
                "target_lookup": {"type": "object", "additionalProperties": {"type": "string"}},
                "quote": {"type": "string"},
            },
            "required": ["link_type", "quote"],
        },
        "description": (
            "existing objects: use the *_lookup object with a name or key property values; "
            f"link types in this call: {link_details}"
        ),
    }


def _action_output_schema(
    mapping: dict[str, Any],
    type_id: str,
    actions: dict[str, OntologyActionType],
    action_schemas: dict[str, dict[str, Any]],
) -> dict[str, Any] | None:
    own_actions = actions_for_type(mapping, type_id, actions)
    if not own_actions:
        return None
    action_specs: list[dict[str, Any]] = []
    action_names: list[str] = []
    param_defs: dict[str, Any] = {}
    for am in own_actions:
        action = actions[str(am.get("action_type_id"))]
        mapped_params = {
            name: spec
            for name, spec in (am.get("params") or {}).items()
            if isinstance(spec, dict) and spec.get("from") != "manual"
        }
        schema = action_schemas.get(action.id) or {}
        declared = schema.get("properties") or {}
        for pname in mapped_params:
            param_defs[pname] = {"type": (declared.get(pname) or {}).get("type", "string")}
        key = action_kind_key(action)
        action_names.append(key)
        action_specs.append(
            {
                "action_type": key,
                "rule_type": action.rule_type,
                "target": (am.get("target") or {}).get("from") or "",
                "params": sorted(mapped_params.keys()),
            }
        )
    return {
        "type": "array",
        "items": {
            "type": "object",
            "properties": {
                "action_type": {"type": "string", "enum": action_names},
                "target_ref": {"type": "string"},
                "target_lookup": {"type": "object", "additionalProperties": {"type": "string"}},
                "params": {"type": "object", "properties": param_defs},
                "quote": {"type": "string"},
            },
            "required": ["action_type", "params", "quote"],
        },
        "description": f"action types in this call: {action_specs}",
    }


def build_type_output_schema(
    mapping: dict,
    type_id: str,
    *,
    object_types: dict[str, ObjectType],
    link_types: dict[str, LinkType],
    actions: dict[str, OntologyActionType],
    action_schemas: dict[str, dict[str, Any]],
) -> dict[str, Any]:
    """The JSON schema the model fills for one object type (one call per type + chunk)."""
    ot = object_types.get(type_id)
    if not ot:
        return {"type": "object", "properties": {}, "required": []}
    properties: dict[str, Any] = {}
    required: list[str] = []
    object_mapping = next(
        (
            om
            for om in mapping.get("objects") or []
            if isinstance(om, dict) and om.get("object_type_id") == type_id
        ),
        None,
    )
    if object_mapping:
        properties["objects"] = _object_output_schema(object_mapping, ot)
        required.append("objects")
    link_schema = _link_output_schema(mapping, type_id, link_types)
    if link_schema:
        properties["links"] = link_schema
        required.append("links")
    action_schema = _action_output_schema(mapping, type_id, actions, action_schemas)
    if action_schema:
        properties["actions"] = action_schema
        required.append("actions")
    return {"type": "object", "properties": properties, "required": required}
