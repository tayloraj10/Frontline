"use client";

import Link from "next/link";
import Button from "@/components/ui/Button";
import { shortDate, type Task } from "@/lib/crm";

export default function TaskRow({
  task,
  busy,
  onToggle,
  onDelete,
}: {
  task: Task;
  busy: boolean;
  onToggle: () => void;
  onDelete?: () => void;
}) {
  const today = new Date().toLocaleDateString("en-CA");
  const overdue = !task.done_at && !!task.due_date && task.due_date < today;
  return (
    <li className="flex items-center gap-3 rounded-2xl bg-zinc-900 px-4 py-2">
      <label className="flex min-h-11 min-w-0 flex-1 items-center gap-3">
        <input type="checkbox" className="h-5 w-5 shrink-0 accent-emerald-500" checked={!!task.done_at} disabled={busy} onChange={onToggle} />
        <span className="min-w-0">
          <span className={task.done_at ? "block text-sm text-zinc-500 line-through" : "block text-sm text-zinc-100"}>{task.title}</span>
          <span className={overdue ? "text-xs text-red-400" : "text-xs text-zinc-500"}>
            {task.due_date ? `Due ${shortDate(task.due_date)}` : "No due date"}
          </span>
        </span>
      </label>
      {task.person_id && (
        <Link href={`/admin/crm/${task.person_id}`} className="max-w-[40%] truncate text-xs font-semibold text-emerald-400">
          {task.person_name}
        </Link>
      )}
      {onDelete && <Button variant="ghost" disabled={busy} onClick={onDelete}>Delete</Button>}
    </li>
  );
}
