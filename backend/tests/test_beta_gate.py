"""The beta agreement gate blocks unsigned testers' money writes and nothing else."""

from uuid import uuid4

import pytest
from fastapi import HTTPException
from fastapi.routing import APIRoute
from starlette.requests import Request

from app.api.routes import beta_agreement
from app.core.auth import CurrentUser
from app.main import app

MONEY_PREFIXES = ("/api/marketplace", "/api/payments", "/api/sponsorships", "/api/sponsorship-pools")


def _request(method: str) -> Request:
    return Request({"type": "http", "method": method, "headers": []})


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


def test_every_money_route_has_the_gate():
    routes = [r for r in app.routes if isinstance(r, APIRoute) and r.path.startswith(MONEY_PREFIXES)]
    assert routes
    missing = [
        r.path
        for r in routes
        if beta_agreement.require_beta_signature not in [d.call for d in r.dependant.dependencies]
    ]
    assert not missing
