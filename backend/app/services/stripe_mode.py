"""One place that decides which Stripe account (test or live) the backend talks to.

STRIPE_MODE=test|live picks the active key set (STRIPE_TEST_* or STRIPE_LIVE_*). With STRIPE_MODE unset,
the mode follows the prefix of the older STRIPE_SECRET_KEY, so an env that predates the switch keeps working.

Stripe ids only exist in the mode that made them, so the data is split by mode too:
- Cached ids and their flags have a live twin column (profiles.stripe_customer_id vs
  stripe_customer_id_live, payouts_enabled vs payouts_enabled_live, and so on). The unsuffixed column is
  test. col() names the right one for a mode.
- Money rows (subscriptions, sponsorships, pool contributions, Hire jobs, webhook events) carry a livemode
  flag. Follow-up calls on a row (refunds, transfers) use the client for that row's mode, not the current one.

Flipping STRIPE_MODE never needs a data wipe: the other mode's ids stay put and come back on a flip back.
"""

from typing import Literal

import stripe

from app.core.config import settings

Mode = Literal["test", "live"]

# Columns that have a live twin named <column>_live (see migration 168).
_MODE_COLUMNS = {"stripe_customer_id", "hire_card_on_file", "stripe_connect_account_id", "payouts_enabled"}


class StripeNotConfigured(RuntimeError):
    pass


def _key_is_live(key: str) -> bool:
    return key.startswith(("sk_live_", "rk_live_"))


def current_mode() -> Mode:
    mode = settings.stripe_mode.strip().lower()
    if mode in ("test", "live"):
        return mode  # type: ignore[return-value]
    return "live" if _key_is_live(settings.stripe_secret_key) else "test"


def mode_of(livemode: bool | None) -> Mode:
    """Mode for a stored row's or event's livemode flag; None means the current mode."""
    if livemode is None:
        return current_mode()
    return "live" if livemode else "test"


def is_live(mode: Mode | None = None) -> bool:
    return (mode or current_mode()) == "live"


def _setting(name: str, mode: Mode) -> str:
    """STRIPE_<MODE>_<NAME>, falling back to the unprefixed STRIPE_<NAME> only when the unprefixed secret key
    belongs to this mode, so a test key can never be picked up as live config or the reverse."""
    value = getattr(settings, f"stripe_{mode}_{name}")
    if value:
        return value
    legacy_key = settings.stripe_secret_key
    if legacy_key and _key_is_live(legacy_key) == (mode == "live"):
        return getattr(settings, f"stripe_{name}")
    return ""


def secret_key(mode: Mode | None = None) -> str:
    mode = mode or current_mode()
    key = _setting("secret_key", mode)
    if key and _key_is_live(key) != (mode == "live"):
        return ""  # a key in the wrong slot is treated as missing rather than charging the wrong account
    return key


def is_configured(mode: Mode | None = None) -> bool:
    return bool(secret_key(mode))


def client(mode: Mode | None = None) -> stripe.StripeClient:
    mode = mode or current_mode()
    key = secret_key(mode)
    if not key:
        raise StripeNotConfigured(f"Stripe {mode} mode is not configured (set STRIPE_{mode.upper()}_SECRET_KEY).")
    return stripe.StripeClient(key)


def client_for(livemode: bool | None) -> stripe.StripeClient:
    """Client for a stored row or event, by its livemode flag."""
    return client(mode_of(livemode))


def price_id(owner_type: str, mode: Mode | None = None) -> str:
    return _setting("price_id_individual" if owner_type == "user" else "price_id_group", mode or current_mode())


def webhook_secrets() -> list[str]:
    """Every configured signing secret across both modes. An event is verified against any of them, then
    handled in the mode its own livemode flag says."""
    names = ("webhook_secret", "connect_webhook_secret")
    secrets = [_setting(n, m) for m in ("test", "live") for n in names]
    return list(dict.fromkeys(s for s in secrets if s))


def col(column: str, mode: Mode | None = None) -> str:
    """The per-mode column name: `payouts_enabled` in test, `payouts_enabled_live` in live."""
    if column not in _MODE_COLUMNS:
        raise ValueError(f"{column} has no per-mode twin")
    return f"{column}_live" if is_live(mode) else column


def livemode_sql(mode: Mode | None = None) -> str:
    """SQL literal for the current mode's livemode flag, for queries that hide the other mode's rows."""
    return "true" if is_live(mode) else "false"
