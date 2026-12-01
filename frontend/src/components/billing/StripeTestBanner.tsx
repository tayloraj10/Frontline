import { ChevronDown, FlaskConical } from "lucide-react";

/** True when the backend talks to the live Stripe account. Null when it can't be reached, so pages show nothing. */
export async function getStripeLive(): Promise<boolean | null> {
  try {
    const res = await fetch(`${process.env.NEXT_PUBLIC_FASTAPI_URL}/api/payments/mode`, { next: { revalidate: 60 } });
    if (!res.ok) return null;
    const body = (await res.json()) as { live?: boolean };
    return typeof body.live === "boolean" ? body.live : null;
  } catch {
    return null;
  }
}

/** Banner for money pages while the backend runs on the Stripe sandbox (STRIPE_LIVE=false). Hidden in live mode. */
export default async function StripeTestBanner({ className = "mb-3" }: { className?: string }) {
  if ((await getStripeLive()) !== false) return null;
  // Native <details> keeps this a server component: one line by default, the full note on click.
  return (
    <details role="status" className={`group text-xs ${className}`}>
      <summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 text-amber-200/90 [&::-webkit-details-marker]:hidden">
        <FlaskConical className="h-3.5 w-3.5 shrink-0 text-amber-300" aria-hidden="true" />
        <span>
          <span className="font-semibold text-amber-200">Test mode</span>, no real money.
        </span>
        <ChevronDown className="h-3.5 w-3.5 shrink-0 transition-transform group-open:rotate-180" aria-hidden="true" />
      </summary>
      <div className="mt-2 flex items-start gap-3 rounded-2xl bg-amber-400/10 px-4 py-3 text-sm ring-1 ring-inset ring-amber-300/40">
        <FlaskConical className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" aria-hidden="true" />
        <p className="text-amber-100">
          <span className="font-bold text-amber-200">Test mode.</span> Payments go through the Stripe sandbox, so no
          real money moves. Pay with card 4242 4242 4242 4242, any future date and any CVC.
        </p>
      </div>
    </details>
  );
}
