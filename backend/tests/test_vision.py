"""Photo auto-fill: what the routes accept and return. The model and database are faked."""

import uuid
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from app.api.routes import vision as routes
from app.core.auth import CurrentUser
from app.core.config import settings
from app.services import vision

R2 = "https://photos.example.com"
PHOTO = f"{R2}/uploads/contributions/a.jpg"
USER = CurrentUser(id=uuid.uuid4(), email="someone@example.com", is_admin=False)


@pytest.fixture(autouse=True)
def r2(monkeypatch):
    monkeypatch.setattr(settings, "r2_public_url", R2)


class _Result:
    def __init__(self, rows):
        self.rows = rows

    def fetchall(self):
        return self.rows

    def fetchone(self):
        return self.first()

    def first(self):
        return self.rows[0] if self.rows else None


class _Db:
    def __init__(self, enabled=1, used=(0, 0), public=1, admin=False):
        self.enabled = enabled
        self.public = public
        self.admin = admin
        self.used = used
        self.writes: list[tuple[str, dict]] = []

    async def execute(self, statement, params=None):
        sql = str(statement)
        if "FROM game_settings" in sql:
            return _Result([("vision_autofill_enabled", self.enabled), ("vision_autofill_public", self.public), ("vision_daily_cap_per_user", 2)])
        if "is_admin FROM profiles" in sql:
            return _Result([SimpleNamespace(is_admin=self.admin)])
        if "count(*)" in sql:
            return _Result([self.used])
        self.writes.append((sql, params))
        return _Result([])

    async def commit(self):
        pass


def _answer(monkeypatch, build):
    async def fake(image_urls, system, prompt, schema):
        return vision.VisionReply(parsed=schema.model_validate(build), model="m", input_tokens=1, output_tokens=2)

    monkeypatch.setattr(vision, "analyze", fake)


@pytest.mark.parametrize(
    "url",
    [
        "https://elsewhere.example.com/uploads/contributions/a.jpg",
        f"{R2}.evil.com/uploads/contributions/a.jpg",
        f"{R2}/uploads/profiles/a.jpg",
        f"{R2}/uploads/contributions/../profiles/a.jpg",
    ],
)
def test_only_our_contribution_photos_are_accepted(url):
    with pytest.raises(HTTPException) as err:
        routes._check_photo_urls([url])
    assert err.value.status_code == 400


@pytest.mark.anyio
async def test_cleanup_returns_small_and_large_counts_within_limits(monkeypatch):
    _answer(monkeypatch, {"small_bags": -1, "large_bags": 999, "unclear": False, "note": "Check the back row."})
    db = _Db()
    result = await routes.analyze_cleanup(routes.CleanupRequest(photo_urls=[PHOTO]), USER, db)
    assert (result["small_bags"], result["large_bags"]) == (0, vision.MAX_BAG_COUNT)
    assert "INSERT INTO vision_analyses" in db.writes[0][0]
    assert "UPDATE vision_analyses" in db.writes[1][0]


@pytest.mark.anyio
async def test_no_trash_means_no_severity(monkeypatch):
    _answer(monkeypatch, {"trash_visible": False, "severity": "low", "note": "No litter."})
    result = await routes.analyze_trash_report(routes.TrashReportRequest(photo_url=PHOTO), USER, _Db())
    assert result["severity"] is None


@pytest.mark.anyio
@pytest.mark.parametrize("db,status", [(_Db(enabled=0), 503), (_Db(used=(2, 2)), 429), (_Db(used=(0, 100)), 429), (_Db(public=0), 503)])
async def test_switch_and_caps_block_before_the_model_is_called(monkeypatch, db, status):
    async def never(*args):
        raise AssertionError("model was called")

    monkeypatch.setattr(vision, "analyze", never)
    with pytest.raises(HTTPException) as err:
        await routes.analyze_trash_report(routes.TrashReportRequest(photo_url=PHOTO), USER, db)
    assert err.value.status_code == status
    assert not db.writes


@pytest.mark.anyio
async def test_model_failure_is_a_503_and_still_counts(monkeypatch):
    async def broken(*args):
        raise vision.VisionUnavailable("refused")

    monkeypatch.setattr(vision, "analyze", broken)
    db = _Db()
    with pytest.raises(HTTPException) as err:
        await routes.analyze_trash_report(routes.TrashReportRequest(photo_url=PHOTO), USER, db)
    assert err.value.status_code == 503
    assert len(db.writes) == 1


@pytest.mark.anyio
async def test_admins_get_it_before_everyone_else(monkeypatch):
    _answer(monkeypatch, {"trash_visible": True, "severity": "high", "note": ""})
    db = _Db(public=0, admin=True)
    result = await routes.analyze_trash_report(routes.TrashReportRequest(photo_url=PHOTO), USER, db)
    assert result["severity"] == "high"


@pytest.mark.anyio
@pytest.mark.parametrize("used,remaining,blocked", [((0, 0), 2, False), ((5, 5), 0, False), ((0, 100), 2, True)])
async def test_usage_says_how_many_reads_are_left(used, remaining, blocked):
    result = await routes.usage(USER, _Db(used=used))
    assert (result["limit"], result["remaining"], bool(result["blocked_message"])) == (2, remaining, blocked)
