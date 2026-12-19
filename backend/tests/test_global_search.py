"""Global search API helpers and smoke checks."""

from __future__ import annotations

from app.api.global_search import allowed_types_from_permissions, parse_types_param
from app.services.identity.permissions.permission_catalog import (
    PERM_ALL,
    PERM_ARTICLES_READ,
    PERM_DOCUMENTS_READ,
    PERM_KB_READ,
    PERM_MEDIA_READ,
    PERM_WIKIS_READ,
)
from app.services.identity.permissions.permission_default_patterns import default_patterns_for_key
from app.services.identity.permissions.permission_pattern_engine import compile_rules_from_rows, resolve_required_permission_keys
from app.models.security_permission import SecurityPermission


_ALL_TYPES = {"documents", "articles", "wiki_spaces", "knowledge_bases", "media"}


def test_parse_types_all():
    assert parse_types_param(None) == _ALL_TYPES
    assert parse_types_param("ALL") == _ALL_TYPES


def test_parse_types_comma():
    assert parse_types_param("documents, articles") == {"documents", "articles"}
    assert parse_types_param("wiki_spaces") == {"wiki_spaces"}


def test_parse_types_invalid_tokens_ignored():
    assert parse_types_param("documents, bogus") == {"documents"}


def test_allowed_types_all_perm():
    assert allowed_types_from_permissions(frozenset({PERM_ALL})) == _ALL_TYPES


def test_allowed_types_granular():
    assert allowed_types_from_permissions(frozenset({PERM_DOCUMENTS_READ, PERM_WIKIS_READ})) == {
        "documents",
        "wiki_spaces",
    }


def test_allowed_types_empty():
    assert allowed_types_from_permissions(frozenset()) == set()


def test_media_has_patterns_like_documents():
    """media:read / media:write are on the media routes and the channel tree, like documents and articles."""
    media_fe, media_be = default_patterns_for_key(PERM_MEDIA_READ)
    write_fe, write_be = default_patterns_for_key("media:write")
    assert "GET /api/media" in media_be
    assert "GET /api/media/*" in media_be
    assert "GET /api/media-channels" in media_be
    assert "GET /api/search" in media_be
    assert "POST /api/media/*" in write_be
    assert "POST /api/media-channels" in write_be
    assert "/media" in media_fe and "/media/*" in media_fe
    assert "/media" in write_fe


def test_resolve_api_search_path_union():
    """GET /api/search is tied to four read keys at the same specificity (strict mode: any one grants access)."""

    def row(key: str, fe: list[str], be: list[str]) -> SecurityPermission:
        return SecurityPermission(
            id=key + "-id",
            key=key,
            label=key,
            description=None,
            frontend_route_patterns=fe,
            backend_api_patterns=be,
            sort_order=0,
        )

    rows = [
        row(PERM_DOCUMENTS_READ, [], ["GET /api/search"]),
        row(PERM_ARTICLES_READ, [], ["GET /api/search"]),
        row(PERM_WIKIS_READ, [], ["GET /api/search"]),
        row(PERM_KB_READ, [], ["GET /api/search"]),
        row(PERM_MEDIA_READ, [], ["GET /api/search"]),
    ]
    rules = compile_rules_from_rows(rows)
    keys = resolve_required_permission_keys("GET", "/api/search", rules)
    assert keys == frozenset(
        {PERM_DOCUMENTS_READ, PERM_ARTICLES_READ, PERM_WIKIS_READ, PERM_KB_READ, PERM_MEDIA_READ}
    )


def test_api_search_requires_auth(client):
    r = client.get("/api/search")
    assert r.status_code == 401
