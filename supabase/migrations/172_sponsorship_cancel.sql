-- Sponsorship removal with refunds, and the payments_admin scoped role.
--
-- closing:   removed by the sponsor or a payments admin; hidden from the map and closed to new
--            claims while live claims and pending reviews finish. Then the leftover is refunded.
-- cancelled: removed, and whatever was left has been refunded to every contributor.
-- refunded:  unchanged meaning, a full refund made from the Stripe dashboard.

ALTER TABLE public.sponsorships DROP CONSTRAINT IF EXISTS sponsorships_status_check;
ALTER TABLE public.sponsorships ADD CONSTRAINT sponsorships_status_check
  CHECK (status IN ('pending_funding', 'funded', 'released', 'refunded', 'exhausted', 'closing', 'cancelled'));

-- refunded_cents: money refunded on this row's own payment intent, service fee share included.
ALTER TABLE public.sponsorships
  ADD COLUMN IF NOT EXISTS refunded_cents integer NOT NULL DEFAULT 0 CHECK (refunded_cents >= 0),
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancelled_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS cancel_reason text;

CREATE INDEX IF NOT EXISTS sponsorships_closing_idx ON public.sponsorships (id) WHERE status = 'closing';

ALTER TABLE public.admin_roles DROP CONSTRAINT IF EXISTS admin_roles_role_check;
ALTER TABLE public.admin_roles ADD CONSTRAINT admin_roles_role_check
  CHECK (role IN ('group_approver', 'business_approver', 'event_manager', 'payments_admin'));
