"""The money gate blocks writes by unsigned testers and by anyone who has not confirmed 18+."""

from uuid import uuid4

import pytest
from fastapi import HTTPException
from fastapi.routing import APIRoute
from starlette.requests import Request

from app.api.routes import beta_agreement
from app.core.auth import CurrentUser
from app.core.client_ip import signer_ip
from app.main import app

MONEY_PREFIXES = ("/api/marketplace", "/api/payments", "/api/sponsorships", "/api/sponsorship-pools")


def _request(method: str, path: str = "/api/payments/x", headers: list | None = None) -> Request:
    return Request({"type": "http", "method": method, "path": path, "headers": headers or []})


@pytest.fixture
def unsigned(monkeypatch):
    async def needs(db, user_id):
        return True

    monkeypatch.setattr(beta_agreement, "needs_signature", needs)


@pytest.mark.anyio
@pytest.mark.parametrize("method", ["POST", "PUT", "PATCH", "DELETE"])
async def test_unsigned_tester_cannot_write(unsigned, method):
    with pytest.raises(HTTPException) as err:
        await beta_agreement.require_beta_signature(_request(method), CurrentUser(id=uuid4()), None)
    assert err.value.status_code == 403


@pytest.mark.anyio
async def test_reads_and_tokenless_callers_pass(unsigned):
    await beta_agreement.require_beta_signature(_request("GET"), CurrentUser(id=uuid4()), None)
    await beta_agreement.require_beta_signature(_request("POST"), None, None)


@pytest.fixture
def signed_but_no_age(monkeypatch):
    async def no(db, user_id):
        return False

    async def yes(db, user_id):
        return True

    monkeypatch.setattr(beta_agreement, "needs_signature", no)
    monkeypatch.setattr(beta_agreement, "needs_age_confirmation", yes)


@pytest.mark.anyio
async def test_unconfirmed_age_cannot_write(signed_but_no_age):
    with pytest.raises(HTTPException) as err:
        await beta_agreement.require_beta_signature(_request("POST"), CurrentUser(id=uuid4()), None)
    assert err.value.status_code == 403


@pytest.mark.anyio
async def test_unconfirmed_age_can_still_read_and_sign(signed_but_no_age):
    user = CurrentUser(id=uuid4())
    await beta_agreement.require_beta_signature(_request("GET"), user, None)
    await beta_agreement.require_beta_signature(_request("POST", "/api/marketplace/agreements/accept"), user, None)


def test_signer_ip_prefers_the_forwarded_client_address():
    request = _request("POST", headers=[(b"x-client-ip", b"203.0.113.7, 10.0.0.1"), (b"x-forwarded-for", b"10.9.9.9")])
    assert signer_ip(request) == "203.0.113.7"


def test_every_money_route_has_the_gate():
    routes = [r for r in app.routes if isinstance(r, APIRoute) and r.path.startswith(MONEY_PREFIXES)]
    assert routes
    missing = [
        r.path
        for r in routes
        if beta_agreement.require_beta_signature not in [d.call for d in r.dependant.dependencies]
    ]
    assert not missing
