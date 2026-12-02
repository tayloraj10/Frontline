import { createClient } from "@/lib/supabase/server";
import { getPaymentsGate } from "@/lib/gameSettings.server";
import { paymentsVisible } from "@/lib/paymentsVisibility";
import { hasPaymentsAdminRole } from "@/lib/adminRoles";
import { PlusFlairContextProvider } from "./PlusFlair";

/** Resolves once per request whether the viewer may see payment flair, then shares it with client lists. */
export default async function PlusFlairProvider({ children }: { children: React.ReactNode }) {
  let visible = false;
  try {
    const gate = await getPaymentsGate();
    if (!gate.preview) {
      // Preview switch off: nobody sees payments, so no per-user lookups.
      visible = false;
    } else if (gate.enabled) {
      // Payments live for everyone: visible to all, so no per-user lookups.
      visible = true;
    } else {
      // Admin-only phase: site admins and payments admins see it. Both lookups run in parallel.
      const supabase = await createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (user) {
        const [adminRow, isPaymentsAdmin] = await Promise.all([
          supabase.from("profiles").select("is_admin").eq("id", user.id).single(),
          hasPaymentsAdminRole(user.id),
        ]);
        const isSiteAdmin = !!(adminRow.data as { is_admin?: boolean } | null)?.is_admin;
        visible = paymentsVisible(gate, isSiteAdmin || isPaymentsAdmin);
      }
    }
  } catch {
    visible = false;
  }
  return <PlusFlairContextProvider visible={visible}>{children}</PlusFlairContextProvider>;
}
