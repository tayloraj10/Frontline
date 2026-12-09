"""Which ways to pay Checkout offers, the same for jobs, sponsorships and pools.

"card" also covers Apple Pay, Google Pay and Link (bank accounts included). Every method here can be saved
and charged later, which jobs need, and confirms right away, which the sponsorship webhook assumes.
Listing them here also means a method switched on in the Stripe Dashboard never appears by accident.
The popup in frontend/src/components/billing/PaymentMethodsInfo.tsx lists the same methods.
"""

import stripe

PAYMENT_METHOD_TYPES = ["card"]


def create_checkout_session(client: stripe.StripeClient, params: dict):
    """Creates a Checkout Session offering only the methods above."""
    return client.checkout.sessions.create(params={**params, "payment_method_types": PAYMENT_METHOD_TYPES})
