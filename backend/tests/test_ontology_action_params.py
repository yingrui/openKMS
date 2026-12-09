"""A parameter that names the object is filled from the object, not asked of the caller."""

from __future__ import annotations

import pytest
from fastapi import HTTPException

from app.api.ontology_action_types import _validate_exclusive
from app.services.ontology_manager.builtin_action_service import object_param_map


def test_the_mapping_is_read_from_the_action_parameters():
    assert object_param_map({"object_params": {"adjustment_id": "id"}}) == {"adjustment_id": "id"}


def test_no_mapping_means_no_auto_fill():
    assert object_param_map(None) == {}
    assert object_param_map({"fields": ["a"]}) == {}
    assert object_param_map({"object_params": ["adjustment_id"]}) == {}


def test_submission_criteria_are_conditions_in_the_filter_grammar():
    from app.services.ontology_manager.builtin_action_service import submission_criteria

    assert submission_criteria({"submission_criteria": ["status:eq:proposed"]}) == [
        "status:eq:proposed"
    ]
    assert submission_criteria({"submission_criteria": "status:eq:proposed"}) == []
    assert submission_criteria({"submission_criteria": [" ", ""]}) == []
    assert submission_criteria(None) == []


def test_an_object_reference_names_a_type_and_how_it_is_identified():
    from app.services.ontology_manager.builtin_action_service import object_ref_params

    assert object_ref_params(
        {"object_refs": {"product_code": {"type": "Product", "property": "code"}}}
    ) == {"product_code": {"type": "Product", "property": "code", "many": False}}
    # A bare type name is the common case: the reference is the object's key.
    assert object_ref_params({"object_refs": {"scenario": "AllocationScenario"}}) == {
        "scenario": {"type": "AllocationScenario", "property": None, "many": False}
    }


def test_a_reference_can_be_a_list_of_objects():
    from app.services.ontology_manager.builtin_action_service import object_ref_params

    assert object_ref_params(
        {"object_refs": {"distributors": {"type": "Distributor", "property": "code", "many": True}}}
    ) == {"distributors": {"type": "Distributor", "property": "code", "many": True}}
    assert object_ref_params({"object_refs": {"x": {"property": "code"}}}) == {}
    assert object_ref_params({"fields": ["x"]}) == {}


def test_submission_permissions_are_required_keys():
    from app.services.ontology_manager.builtin_action_service import submission_permissions

    assert submission_permissions({"submission_permissions": ["ontology:write"]}) == ["ontology:write"]
    assert submission_permissions({"submission_permissions": "ontology:write"}) == []
    assert submission_permissions({}) == []


def test_creating_an_object_is_not_a_per_object_action():
    from app.services.ontology_manager.builtin_action_service import runs_per_object

    assert runs_per_object("object_modify", None) is True
    assert runs_per_object("object_delete", None) is True
    # Creating one assumption is one assumption, not one per ticked row.
    assert runs_per_object("object_create", None) is False
    # A function says so itself, by naming the object among its parameters.
    assert runs_per_object("function", {"object_params": {"adjustment_id": "id"}}) is True
    assert runs_per_object("function", {"fields": ["cycle"]}) is False


def test_an_inline_edit_names_the_property_and_its_parameter():
    from app.services.ontology_manager.builtin_action_service import inline_edit_spec

    assert inline_edit_spec({"inline_edit": {"prop": "is_selected"}}) == {
        "prop": "is_selected",
        "param": "is_selected",
    }
    assert inline_edit_spec({"inline_edit": {"prop": "status", "param": "new_status"}}) == {
        "prop": "status",
        "param": "new_status",
    }
    assert inline_edit_spec({"inline_edit": {}}) is None
    assert inline_edit_spec(None) is None


def test_picking_one_of_a_set_is_declared_not_guessed():
    from app.services.ontology_manager.builtin_action_service import selects_one_of_a_set

    assert selects_one_of_a_set({"exclusive": True}) is True
    assert selects_one_of_a_set({"fields": ["is_selected"]}) is False
    assert selects_one_of_a_set(None) is False


def test_running_over_a_whole_set_is_opt_in():
    from app.services.ontology_manager.builtin_action_service import may_run_over_a_set

    assert may_run_over_a_set({"batch": True}) is True
    # Anything else — including a modify that is per object — is not offered for a set.
    assert may_run_over_a_set({"fields": ["x"]}) is False
    assert may_run_over_a_set({"batch": "yes"}) is False
    assert may_run_over_a_set(None) is False


def test_exclusive_must_name_a_property_and_a_group():
    """`exclusive: true` promised "one of a set" and nothing enforced it; the shape now says what to enforce."""
    _validate_exclusive({"exclusive": {"prop": "is_selected", "within": ["cycle"]}}, {"is_selected", "cycle"})
    _validate_exclusive({}, None)
    for bad in (True, {"prop": ""}, {"prop": "is_selected", "within": "cycle"}):
        with pytest.raises(HTTPException):
            _validate_exclusive({"exclusive": bad}, None)
    with pytest.raises(HTTPException):
        _validate_exclusive({"exclusive": {"prop": "nope"}}, {"is_selected"})


def test_an_action_is_offered_in_an_exploration_only_if_it_concerns_the_set():
    """A create-from-fields action is not about the objects on screen.

    Creating one object while seven rows are ticked reads as "do this to those seven"; it creates one. The manager's
    Instances tab is where a single object is created from a form.
    """
    from app.services.ontology_manager.builtin_action_service import concerns_a_set

    assert concerns_a_set("object_modify", None) is True
    assert concerns_a_set("object_delete", None) is True
    # `addHolding`: a create whose form is a plain field list.
    assert concerns_a_set("object_create", {"fields": ["id", "portfolio_id"]}) is False
    # A create that names a selected object is about the selection: the form is prefilled from it.
    assert (
        concerns_a_set("object_create", {"object_params": {"distributor_id": "id"}}) is True
    )
    # A function action with no object parameter creates from fields too.
    assert concerns_a_set("function", {"fields": ["cycle", "effect"]}) is False
    # …unless the author allowed running it over the whole set.
    assert concerns_a_set("function", {"batch": True, "fields": ["cycle"]}) is True
