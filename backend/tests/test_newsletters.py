import base64
import hashlib
import hmac

import pytest
from fastapi import HTTPException

from app.api.routes.contact_prefs import normalize_phone
from app.api.routes.newsletters import verify_signature
from app.services import newsletter_email


def test_phone_is_normalized():
    assert normalize_phone("(212) 555-0142") == "+12125550142"
    assert normalize_phone("1 212 555 0142") == "+12125550142"
    assert normalize_phone("+44 20 7946 0958") == "+442079460958"
    assert normalize_phone("  ") is None


@pytest.mark.parametrize("raw", ["555-0142", "call me", "212555014x"])
def test_bad_phone_is_rejected(raw):
    with pytest.raises(HTTPException):
        normalize_phone(raw)


def test_webhook_signature():
    secret = "whsec_" + base64.b64encode(b"key").decode()
    digest = hmac.new(b"key", b"msg_1.1000.{}", hashlib.sha256).digest()
    headers = {"svix-id": "msg_1", "svix-timestamp": "1000", "svix-signature": "v1," + base64.b64encode(digest).decode()}
    assert verify_signature(secret, headers, b"{}", now=1000)
    assert not verify_signature(secret, headers, b"{ }", now=1000)
    assert not verify_signature(secret, headers, b"{}", now=2000)
    assert not verify_signature(secret, {}, b"{}", now=1000)


def test_email_escapes_text_and_keeps_unsubscribe_link():
    html, plain = newsletter_email.render(
        body="<script>hi</script>\n\nSee https://example.com/a.",
        image_url=None,
        pdf_url=None,
        unsubscribe_url=newsletter_email.UNSUBSCRIBE_VARIABLE,
    )
    assert "<script>" not in html
    assert '<a href="https://example.com/a">https://example.com/a</a>.' in html
    assert newsletter_email.UNSUBSCRIBE_VARIABLE in html
    assert newsletter_email.UNSUBSCRIBE_VARIABLE in plain
