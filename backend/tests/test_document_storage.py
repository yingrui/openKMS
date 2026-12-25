"""Tests for document storage key layout and dual-read resolver."""

from unittest.mock import patch

import pytest

from app.services.documents.document_storage import (
    document_object_key,
    document_original_missing,
    document_parse_cache_present,
    is_legacy_document_hash_prefix,
    legacy_document_prefix,
    normalize_logical_document_path,
    resolve_document_object_key,
    validate_file_hash,
)

_HASH = "a" * 64


def test_validate_file_hash_rejects_invalid() -> None:
    with pytest.raises(ValueError):
        validate_file_hash("not-a-hash")


def test_document_object_key() -> None:
    assert document_object_key(_HASH, "original.pdf") == f"documents/{_HASH}/original.pdf"


def test_legacy_document_prefix_detection() -> None:
    assert is_legacy_document_hash_prefix(f"{_HASH}/")
    assert not is_legacy_document_hash_prefix("documents/")


def test_normalize_logical_path_strips_hash_prefix() -> None:
    rel = normalize_logical_document_path(_HASH, f"{_HASH}/layout_det_0.png")
    assert rel == "layout_det_0.png"
    rel2 = normalize_logical_document_path(_HASH, f"documents/{_HASH}/markdown.md")
    assert rel2 == "markdown.md"


def test_resolve_prefers_new_path() -> None:
    new_key = document_object_key(_HASH, "result.json")
    with patch("app.services.documents.document_storage.object_exists", side_effect=lambda k: k == new_key):
        assert resolve_document_object_key(_HASH, "result.json") == new_key


def test_resolve_falls_back_to_legacy() -> None:
    old_key = f"{legacy_document_prefix(_HASH)}/result.json"
    with patch(
        "app.services.documents.document_storage.object_exists",
        side_effect=lambda k: k == old_key,
    ):
        assert resolve_document_object_key(_HASH, "result.json") == old_key


def test_resolve_returns_none_when_missing() -> None:
    with patch("app.services.documents.document_storage.object_exists", return_value=False):
        assert resolve_document_object_key(_HASH, "missing.bin") is None


def _storage_on(monkeypatch: pytest.MonkeyPatch) -> None:
    from app.config import settings

    monkeypatch.setattr(settings, "aws_access_key_id", "k")
    monkeypatch.setattr(settings, "aws_secret_access_key", "s")


def test_document_original_missing_names_the_key(monkeypatch: pytest.MonkeyPatch) -> None:
    """A document whose upload never landed gets a one-line reason, not a boto3 traceback."""
    _storage_on(monkeypatch)
    with patch("app.services.documents.document_storage.object_exists", return_value=False):
        assert document_original_missing(_HASH, "pdf") == f"documents/{_HASH}/original.pdf"


def test_document_original_missing_none_when_present(monkeypatch: pytest.MonkeyPatch) -> None:
    _storage_on(monkeypatch)
    with patch("app.services.documents.document_storage.object_exists", return_value=True):
        assert document_original_missing(_HASH, "pdf") is None


def test_document_original_missing_defers_when_storage_is_off(monkeypatch: pytest.MonkeyPatch) -> None:
    """Without storage configured nothing can be said about the object; the pipeline's error stands."""
    from app.config import settings

    monkeypatch.setattr(settings, "aws_access_key_id", "")
    assert document_original_missing(_HASH, "pdf") is None


def test_document_original_missing_treats_an_unusable_hash_as_missing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _storage_on(monkeypatch)
    reason = document_original_missing("", "pdf")
    assert reason is not None and "invalid file_hash" in reason


def test_document_parse_cache_present(monkeypatch: pytest.MonkeyPatch) -> None:
    _storage_on(monkeypatch)
    key = f"documents/{_HASH}/result.json"
    with patch("app.services.documents.document_storage.object_exists", side_effect=lambda k: k == key):
        assert document_parse_cache_present(_HASH) is True
    with patch("app.services.documents.document_storage.object_exists", return_value=False):
        assert document_parse_cache_present(_HASH) is False
