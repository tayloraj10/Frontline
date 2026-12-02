import pytest

from types import SimpleNamespace

import stripe

from app.services import connect, marketplace, marketplace_payments as mp, sponsorships

pytestmark = pytest.mark.anyio


async def test_house_balance_check_blocks_when_short(monkeypatch):
    async def balance(_db):
        return 50_000, 20_000  # $500 available, $200 already committed

    monkeypatch.setattr(sponsorships, "house_balance_cents", balance)
    await sponsorships.assert_house_balance(None, 30_000)  # exactly covered
    with pytest.raises(ValueError, match="short by \$0.01"):
        await sponsorships.assert_house_balance(None, 30_001)


async def test_house_funding_is_limited_to_sites_and_areas():
    with pytest.raises(ValueError, match="Only sites and areas"):
        await sponsorships.create_sponsorship_checkout_session(
            None,
            sponsor_type="user",
            sponsor_user_id=None,
            sponsor_business_id=None,
            target_type="general",
            target_cleanup_id=None,
            target_geo_unit_id=None,
            amount_cents=5000,
            message=None,
            success_url="x",
            cancel_url="x",
            model="general",
            house_funded_by="00000000-0000-0000-0000-000000000001",
        )


def _house_job(**kw):
    return {"id": "j1", "cleaner_id": "c1", "price_cents": 5000, "platform_fee_cents": 0, "fee_on_top": False,
            "house_funded": True, "livemode": False, "stripe_payment_intent_id": None, **kw}


async def test_house_job_is_never_charged():
    assert await marketplace._charge(None, _house_job()) is None


def _fake_stripe(monkeypatch, captured, error=None):
    class Transfers:
        def create(self, params, options):
            if error:
                raise error
            captured.update(params)
            return SimpleNamespace(id="tr_1")

    monkeypatch.setattr(mp, "is_configured", lambda mode=None: True)
    monkeypatch.setattr(mp, "_client", lambda mode=None: SimpleNamespace(transfers=Transfers()))

    async def account_for(_db, _uid, _mode):
        return "acct_1", True

    monkeypatch.setattr(connect, "account_for", account_for)


async def test_house_job_payout_draws_on_platform_balance(monkeypatch):
    captured = {}
    _fake_stripe(monkeypatch, captured)
    assert await mp.pay_out(None, _house_job()) == "tr_1"
    assert "source_transaction" not in captured
    assert captured["amount"] == 5000
    assert captured["metadata"]["house_funded"] == "true"


async def test_house_payout_balance_error_is_actionable(monkeypatch):
    err = stripe.InvalidRequestError("Insufficient funds", param=None, code="balance_insufficient")
    _fake_stripe(monkeypatch, {}, error=err)
    with pytest.raises(mp.PaymentError, match="Frontline balance in Stripe is too low"):
        await mp.pay_out(None, _house_job())


async def test_house_job_refund_is_a_noop(monkeypatch):
    monkeypatch.setattr(mp, "is_configured", lambda mode=None: True)
    await mp.refund(_house_job())  # no payment intent, so nothing to call
