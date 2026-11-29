"""articles — list/get/markdown/create/relationships."""
from __future__ import annotations

import argparse
import json

import pytest


def test_articles_list(mock_api):
    recorded, responses = mock_api
    responses[("GET", "/api/articles")] = (200, {"items": [], "total": 0})

    from openkms.commands.articles import cmd_list

    cmd_list(argparse.Namespace(channel_id="c1", search="", limit=5, offset=0))

    p = recorded[-1].url.params
    assert p["channel_id"] == "c1"
    assert p["limit"] == "5"
    assert "search" not in p


def test_articles_relationships_list(mock_api):
    recorded, responses = mock_api
    responses[("GET", "/api/articles/a1/relationships")] = (
        200,
        {"outgoing": [], "incoming": []},
    )

    from openkms.commands.articles import cmd_relationships_list

    cmd_relationships_list(argparse.Namespace(id="a1"))
    assert recorded[-1].url.path == "/api/articles/a1/relationships"


def test_articles_relationships_create_yes(mock_api):
    recorded, responses = mock_api
    responses[("POST", "/api/articles/a1/relationships")] = (
        201,
        {
            "id": "r1",
            "relation_type": "see_also",
            "peer_article_id": "a2",
            "peer_article_name": "b",
            "note": None,
            "created_at": "2026-01-01T00:00:00Z",
        },
    )

    from openkms.commands.articles import cmd_relationships_create

    cmd_relationships_create(
        argparse.Namespace(
            id="a1",
            target_id="a2",
            relation_type="see_also",
            note="",
            yes=True,
            dry_run=False,
        )
    )
    assert json.loads(recorded[-1].content) == {
        "target_article_id": "a2",
        "relation_type": "see_also",
    }


def test_articles_list_uses_default_channel_from_config(monkeypatch, mock_api):
    recorded, responses = mock_api
    responses[("GET", "/api/articles")] = (200, {"items": [], "total": 0})

    def fake_cfg():
        return {
            "api_base_url": "http://t",
            "api_key": "k",
            "raw": {},
            "default_document_channel_id": None,
            "default_article_channel_id": "art-ch",
        }

    import openkms.commands.articles as amod

    monkeypatch.setattr(amod, "load_config", fake_cfg)
    from openkms.commands.articles import cmd_list

    cmd_list(argparse.Namespace(channel_id="", search="", limit=5, offset=0))
    assert recorded[-1].url.params["channel_id"] == "art-ch"


def test_articles_create_with_inline_markdown(mock_api):
    recorded, responses = mock_api
    responses[("POST", "/api/articles")] = (200, {"id": "a1"})

    from openkms.commands.articles import cmd_create

    cmd_create(
        argparse.Namespace(
            channel_id="c1",
            name="Title",
            markdown="# md",
            markdown_file="",
            origin_url="",
            yes=True,
            dry_run=False,
        )
    )

    body = json.loads(recorded[-1].content)
    assert body == {"channel_id": "c1", "name": "Title", "markdown": "# md"}


def test_articles_reviews_latest(mock_api):
    recorded, responses = mock_api
    responses[("GET", "/api/articles/a1/reviews/latest")] = (
        200,
        {
            "id": "rev1",
            "article_id": "a1",
            "result": {
                "pass": False,
                "overall_score": 0.55,
                "summary": "Needs citations.",
                "criteria": [{"id": "clarity", "label": "Clarity", "score": 3, "notes": "ok"}],
                "suggestions": ["Add sources"],
            },
            "created_at": "2026-01-01T00:00:00Z",
        },
    )

    from openkms.commands.articles import cmd_reviews_latest

    cmd_reviews_latest(argparse.Namespace(id="a1"))
    assert recorded[-1].url.path == "/api/articles/a1/reviews/latest"


def test_articles_review_run_yes(mock_api):
    recorded, responses = mock_api
    responses[("POST", "/api/articles/a1/review")] = (
        200,
        {"id": "rev2", "article_id": "a1", "result": {"pass": True, "overall_score": 0.9}},
    )

    from openkms.commands.articles import cmd_review_run

    cmd_review_run(
        argparse.Namespace(id="a1", model_id="", prompt="", yes=True, dry_run=False)
    )
    assert recorded[-1].url.path == "/api/articles/a1/review"
    assert recorded[-1].content is None or recorded[-1].content == b""


def test_articles_markdown(mock_api, capsys):
    _, responses = mock_api
    responses[("GET", "/api/articles/a9")] = (200, {"id": "a9", "markdown": "## hi"})

    from openkms.commands.articles import cmd_markdown

    cmd_markdown(argparse.Namespace(id="a9", out=""))

    assert "## hi" in capsys.readouterr().out


def test_articles_attachments_list(mock_api):
    recorded, responses = mock_api
    responses[("GET", "/api/articles/a1/attachments")] = (200, [])

    from openkms.commands.articles import cmd_attachments_list

    cmd_attachments_list(argparse.Namespace(id="a1"))
    assert recorded[-1].url.path == "/api/articles/a1/attachments"


def test_articles_attachments_upload_multipart(mock_api, tmp_path):
    recorded, responses = mock_api
    responses[("POST", "/api/articles/a1/attachments")] = (
        200,
        {
            "id": "att1",
            "article_id": "a1",
            "storage_path": "attachments/deck.html",
            "original_filename": "deck.html",
            "size_bytes": 2,
            "content_type": None,
            "created_at": "2026-01-01T00:00:00Z",
        },
    )

    f = tmp_path / "deck.html"
    f.write_text("hi", encoding="utf-8")

    from openkms.commands.articles import cmd_attachments_upload

    cmd_attachments_upload(argparse.Namespace(id="a1", file=str(f), yes=True, dry_run=False))

    req = recorded[-1]
    assert req.method == "POST"
    assert req.url.path == "/api/articles/a1/attachments"
    assert b"deck.html" in req.content


def test_articles_attachments_upload_missing_file(mock_api, tmp_path):
    from openkms.commands.articles import cmd_attachments_upload

    with pytest.raises(SystemExit):
        cmd_attachments_upload(
            argparse.Namespace(id="a1", file=str(tmp_path / "nope.html"), yes=True, dry_run=False)
        )


def test_articles_attachments_delete(mock_api, capsys):
    recorded, responses = mock_api
    responses[("DELETE", "/api/articles/a1/attachments/att1")] = (204, b"")

    from openkms.commands.articles import cmd_attachments_delete

    cmd_attachments_delete(
        argparse.Namespace(id="a1", attachment_id="att1", yes=True, dry_run=False)
    )
    assert recorded[-1].method == "DELETE"
    assert "att1" in capsys.readouterr().out


def test_articles_put_markdown(mock_api, tmp_path):
    recorded, responses = mock_api
    responses[("PUT", "/api/articles/a1/markdown")] = (200, {"id": "a1"})
    source = tmp_path / "note.md"
    source.write_text("# Hello\n", encoding="utf-8")

    from openkms.commands.articles import cmd_put_markdown

    cmd_put_markdown(argparse.Namespace(id="a1", file=str(source), markdown=None, yes=True, dry_run=False))
    req = recorded[-1]
    assert req.method == "PUT"
    assert req.url.path == "/api/articles/a1/markdown"
    assert json.loads(req.content) == {"markdown": "# Hello\n"}


def test_articles_put_markdown_requires_content(mock_api):
    from openkms.commands.articles import cmd_put_markdown

    with pytest.raises(SystemExit):
        cmd_put_markdown(argparse.Namespace(id="a1", file="", markdown=None, yes=True, dry_run=False))


def test_articles_update_sends_only_the_given_fields(mock_api):
    """改名不该重发正文，也不该丢掉 id —— 这正是 delete + create 做不到的。"""
    recorded, responses = mock_api
    responses[("PATCH", "/api/articles/a1")] = (200, {"id": "a1", "name": "新名字"})

    from openkms.commands.articles import cmd_update

    cmd_update(
        argparse.Namespace(
            id="a1", name="新名字", slug=None, channel_id=None, yes=True, dry_run=False
        )
    )
    body = json.loads(recorded[-1].content)
    assert body == {"name": "新名字"}


def test_articles_update_requires_a_field(mock_api):
    from openkms.commands.articles import cmd_update

    with pytest.raises(SystemExit) as exc:
        cmd_update(
            argparse.Namespace(
                id="a1", name=None, slug=None, channel_id=None, yes=True, dry_run=False
            )
        )
    assert exc.value.code == 2
