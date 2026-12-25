"""S3 keys for content-addressed documents: documents/{file_hash}/..."""

from __future__ import annotations

import re

from app.services.platform.storage import STORAGE_ERRORS, object_exists

#: Reading a document artifact: it can be missing (OSError), unreadable (storage) or malformed.
DOCUMENT_ARTIFACT_ERRORS: tuple[type[BaseException], ...] = (
    *STORAGE_ERRORS,
    KeyError,
    TypeError,
    ValueError,
)

_DOCUMENT_PREFIX = "documents"
_FILE_HASH_RE = re.compile(r"^[a-f0-9]{64}$")
_LEGACY_DOCUMENT_HASH_PREFIX_RE = re.compile(r"^[a-f0-9]{64}/$")


def validate_file_hash(file_hash: str) -> str:
    h = (file_hash or "").strip().lower()
    if not _FILE_HASH_RE.fullmatch(h):
        raise ValueError("Invalid file_hash")
    return h


def is_legacy_document_hash_prefix(prefix: str) -> bool:
    return bool(_LEGACY_DOCUMENT_HASH_PREFIX_RE.fullmatch(prefix))


def document_prefix(file_hash: str) -> str:
    return f"{_DOCUMENT_PREFIX}/{validate_file_hash(file_hash)}"


def document_object_key(file_hash: str, relative_path: str) -> str:
    rel = relative_path.lstrip("/")
    if not rel or ".." in rel:
        raise ValueError("Invalid path")
    return f"{document_prefix(file_hash)}/{rel}"


def document_original_missing(file_hash: str, file_ext: str) -> str | None:
    """The storage key of the uploaded original when it is not there, else None.

    A document whose file never reached storage — an old seed row, a failed upload, a delete — used
    to start the parse CLI, which then failed with boto3's `NoSuchKey` traceback on screen. Ask the
    bucket first, and name the key that is missing.

    ``None`` when storage is not configured: nothing can be said about the object then, and the
    pipeline's own error is the honest one.
    """
    from app.config import settings

    if not settings.storage_enabled:
        return None
    try:
        key = document_object_key(file_hash, f"original.{file_ext or 'pdf'}")
    except ValueError:
        # No usable hash means no object to point at: same answer as a missing one.
        return f"invalid file_hash {file_hash!r}"
    return None if object_exists(key) else key


def document_parse_cache_present(file_hash: str) -> bool:
    """Whether storage already has a parse result for this hash (existence only, no download).

    Used where a caller only needs "could the worker finish from cache instead of the original" —
    the worker's own `_load_parse_cache_from_s3` still decides whether the cached output is usable.
    """
    from app.config import settings

    if not settings.storage_enabled:
        return False
    try:
        key = document_object_key(file_hash, "result.json")
    except ValueError:
        return False
    return object_exists(key)


def legacy_document_prefix(file_hash: str) -> str:
    return validate_file_hash(file_hash)


def legacy_document_object_key(file_hash: str, relative_path: str) -> str:
    rel = relative_path.lstrip("/")
    if not rel or ".." in rel:
        raise ValueError("Invalid path")
    return f"{validate_file_hash(file_hash)}/{rel}"


def normalize_logical_document_path(file_hash: str, path: str) -> str:
    """Return path relative to the document bundle (strip logical hash prefix if present)."""
    p = path.lstrip("/")
    if ".." in p:
        raise ValueError("Invalid path")
    hash_prefix = validate_file_hash(file_hash) + "/"
    if p.lower().startswith(hash_prefix.lower()):
        return p[len(hash_prefix) :]
    doc_prefix = f"{_DOCUMENT_PREFIX}/{validate_file_hash(file_hash)}/"
    if p.lower().startswith(doc_prefix.lower()):
        return p[len(doc_prefix) :]
    return p


def resolve_document_object_key(file_hash: str, path: str) -> str | None:
    """Prefer documents/{hash}/…; fall back to legacy {hash}/…"""
    try:
        rel = normalize_logical_document_path(file_hash, path)
    except ValueError:
        return None
    if not rel:
        return None
    new_key = document_object_key(file_hash, rel)
    if object_exists(new_key):
        return new_key
    old_key = legacy_document_object_key(file_hash, rel)
    if object_exists(old_key):
        return old_key
    return None


def get_document_object(file_hash: str, path: str) -> bytes:
    from app.services.platform.storage import get_object

    key = resolve_document_object_key(file_hash, path)
    if not key:
        raise FileNotFoundError(path)
    return get_object(key)
