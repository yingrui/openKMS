"""The two values a row records about whoever created it."""

from app.services.identity.acl.caller import Caller
from app.services.identity.actor import NAME_COLUMN_LIMIT, display_name, subject


def test_subject_is_the_token_subject_and_nothing_else():
    assert subject({"sub": "user-1"}) == "user-1"
    assert subject({}) is None
    assert subject(None) is None
    # A non-string subject would reach a VARCHAR column as whatever the IdP sent.
    assert subject({"sub": 12345}) is None
    assert subject({"sub": None}) is None


def test_display_name_prefers_the_username_then_the_name():
    assert display_name({"preferred_username": "ann", "name": "Ann Lee"}) == "ann"
    assert display_name({"name": "Ann Lee"}) == "Ann Lee"
    assert display_name({"preferred_username": "", "name": "Ann Lee"}) == "Ann Lee"
    assert display_name({}) is None
    assert display_name(None) is None


def test_display_name_is_trimmed_and_capped_to_the_column():
    assert display_name({"name": "  Ann Lee  "}) == "Ann Lee"
    # Whitespace is not a name: it renders as an empty cell that looks like missing data.
    assert display_name({"name": "   "}) is None
    long = "x" * (NAME_COLUMN_LIMIT + 50)
    assert len(display_name({"name": long}) or "") == NAME_COLUMN_LIMIT


def test_caller_reports_both_values():
    caller = Caller.of({"sub": "user-1", "preferred_username": " ann "})
    assert (caller.sub, caller.name) == ("user-1", "ann")
    # `sub` given explicitly still wins over the payload, and the name still comes from the claims.
    named = Caller.of({"preferred_username": "ann"}, sub="explicit")
    assert (named.sub, named.name) == ("explicit", "ann")
    assert Caller.of().name is None
