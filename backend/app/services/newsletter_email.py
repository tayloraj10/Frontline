"""Builds the HTML and plain text of a newsletter. No designer: plain text, an optional image and PDF."""

import re
from html import escape

from app.core.config import settings
from app.services.email import render_cta_button, wrap_email_html

UNSUBSCRIBE_VARIABLE = "{{{RESEND_UNSUBSCRIBE_URL}}}"
_URL = re.compile(r"https?://[^\s<]+[^\s<.,;:!?)\]]")
_REASON = "You are getting this because partnership and marketing emails are on in your Frontline settings."


def _paragraphs(body: str) -> str:
    blocks = [b.strip() for b in re.split(r"\n\s*\n", body.replace("\r\n", "\n")) if b.strip()]
    out = []
    for block in blocks:
        html = _URL.sub(lambda m: f'<a href="{m.group(0)}">{m.group(0)}</a>', escape(block))
        out.append(f'<p style="margin:0 0 16px 0;">{html.replace(chr(10), "<br>")}</p>')
    return "".join(out)


def render(*, body: str, image_url: str | None, pdf_url: str | None, unsubscribe_url: str) -> tuple[str, str]:
    address = settings.newsletter_postal_address or "[mailing address not set]"
    content = ""
    if image_url:
        content += (
            f'<img src="{escape(image_url)}" alt="" width="416" '
            f'style="display:block; width:100%; height:auto; margin:0 0 16px 0;">'
        )
    content += _paragraphs(body)
    if pdf_url:
        content += f'<p style="margin:0 0 16px 0;">{render_cta_button(escape(pdf_url), "View the PDF")}</p>'
    footer = (
        f'{_REASON} <a href="{unsubscribe_url}" style="color:#71717a;">Unsubscribe</a><br>'
        f"{escape(address)}<br>"
    )

    plain = [body.strip()]
    if image_url:
        plain.append(f"Image: {image_url}")
    if pdf_url:
        plain.append(f"PDF: {pdf_url}")
    plain.append(f"{_REASON}\nUnsubscribe: {unsubscribe_url}\n{address}")
    return wrap_email_html(content, footer=footer), "\n\n".join(p for p in plain if p)
