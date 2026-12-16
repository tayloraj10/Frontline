import BackButton from "@/components/ui/BackButton";
import { PageShell } from "@/components/ui/PageShell";
import { requireAdminPage } from "../requireAdminPage";
import PersonView from "./PersonView";

export default async function CrmPersonPage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdminPage();
  const { id } = await params;
  return (
    <PageShell>
      <div className="mb-4">
        <BackButton href="/admin?tab=crm" label="CRM" />
      </div>
      <PersonView id={id} />
    </PageShell>
  );
}
