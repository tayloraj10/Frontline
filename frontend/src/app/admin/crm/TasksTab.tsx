"use client";

import { EmptyState } from "@/components/ui/PageShell";
import Spinner from "@/components/ui/Spinner";
import { crmFetch, type Task } from "@/lib/crm";
import TaskRow from "./TaskRow";
import { useCrmData } from "./useCrmData";

export default function TasksTab() {
  const { data, error, busy, run } = useCrmData<Task[]>("/tasks");
  if (!data) return error ? <p className="text-sm text-red-400">{error}</p> : <Spinner />;

  return (
    <div className="flex flex-col gap-2">
      {error && <p className="text-sm text-red-400">{error}</p>}
      {!data.length && <EmptyState title="No open follow-ups" body="Add one from a person's page." />}
      <ul className="flex flex-col gap-2">
        {data.map((t) => (
          <TaskRow key={t.id} task={t} busy={busy} onToggle={() => run(() => crmFetch(`/tasks/${t.id}`, "PATCH", { done: true }))} />
        ))}
      </ul>
    </div>
  );
}
