import InfoModal from "@/components/ui/InfoModal";

type Method = { name: string; detail?: string };

// Keep in step with backend/app/services/checkout_methods.py.
const PAY: Method[] = [
  { name: "Debit or credit card" },
  { name: "Apple Pay or Google Pay", detail: "On devices and browsers that have it set up." },
  { name: "Bank account", detail: "Through Link, Stripe's saved checkout." },
];

const GET_PAID: Method[] = [
  { name: "US bank account" },
];

/** Text-and-icon button that opens the list of ways to pay (Fund) or to get paid (Earn). */
export default function PaymentMethodsInfo({ side }: { side: "pay" | "get-paid" }) {
  const paying = side === "pay";
  const title = paying ? "Ways to pay" : "Ways to get paid";
  return (
    <div className="mb-4">
      <InfoModal label={title} title={title}>
        <p className="text-sm text-zinc-300">
          {paying
            ? "The same for hiring, sponsoring and crowdfunds. Stripe handles every payment."
            : "The same for jobs and sponsored cleanups. Stripe sends your money to the account you add during payout setup."}
        </p>
        <ul className="mt-3 space-y-2">
          {(paying ? PAY : GET_PAID).map((m) => (
            <li key={m.name} className="rounded-2xl bg-zinc-800/60 px-4 py-3">
              <span className="block text-sm font-bold text-zinc-100">{m.name}</span>
              {m.detail && <span className="block text-xs text-zinc-400">{m.detail}</span>}
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-zinc-500">
          {paying
            ? "For a job, your payment method is saved and charged only when a cleaner takes it."
            : "PayPal, Venmo, Zelle and Cash App are not supported."}
        </p>
      </InfoModal>
    </div>
  );
}
