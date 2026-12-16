"use client";

import Link from "next/link";
import { useState } from "react";
import { Card } from "@/components/ui/Card";
import { ChoiceChips, Note, Select } from "@/components/ui/fields";
import Spinner from "@/components/ui/Spinner";
import { PIPELINES, STAGES, crmFetch, money, type Deal, type PipelineKey, type StageKey } from "@/lib/crm";
import { useCrmData } from "./useCrmData";

export default function PipelineTab() {
  const { data, error, busy, run } = useCrmData<Deal[]>("/deals");
  const [pipeline, setPipeline] = useState<PipelineKey>("funding");
  if (!data) return error ? <p className="text-sm text-red-400">{error}</p> : <Spinner />;

  const move = (d: Deal, stage: StageKey) =>
    run(() =>
      crmFetch(`/deals/${d.id}`, "PATCH", {
        pipeline: d.pipeline,
        stage,
        title: d.title,
        amount_cents: d.amount_cents,
        next_step: d.next_step,
      })
    );
  const inPipeline = data.filter((d) => d.pipeline === pipeline);

  return (
    <div className="flex flex-col gap-4">
      <ChoiceChips value={pipeline} options={[...PIPELINES]} onChange={setPipeline} />
      {error && <p className="text-sm text-red-400">{error}</p>}
      {!inPipeline.length && <Note>Nothing here yet. Add a deal from a person&apos;s page.</Note>}
      {/* Columns side by side, swiped horizontally on a phone. */}
      <div className="flex snap-x gap-3 overflow-x-auto pb-2">
        {STAGES.map((stage) => {
          const deals = inPipeline.filter((d) => d.stage === stage.value);
          const total = deals.reduce((sum, d) => sum + (d.amount_cents ?? 0), 0);
          return (
            <section key={stage.value} className="flex w-64 shrink-0 snap-start flex-col gap-2">
              <h2 className="text-sm font-bold text-zinc-200">
                {stage.label} <span className="font-normal text-zinc-500">{deals.length}{total ? ` · ${money(total)}` : ""}</span>
              </h2>
              {deals.map((d) => (
                <Card key={d.id} padding="sm" className="flex flex-col gap-2">
                  <div>
                    <p className="text-sm font-semibold text-zinc-100">{d.title}</p>
                    <Link href={`/admin/crm/${d.person_id}`} className="text-xs font-semibold text-emerald-400">
                      {[d.person_name, d.organization].filter(Boolean).join(" · ")}
                    </Link>
                    {d.amount_cents != null && <p className="text-xs text-zinc-400">{money(d.amount_cents)}</p>}
                    {d.next_step && <p className="text-xs text-zinc-500">Next: {d.next_step}</p>}
                  </div>
                  <Select aria-label={`Stage for ${d.title}`} value={d.stage} disabled={busy} onChange={(e) => move(d, e.target.value as StageKey)}>
                    {STAGES.map((s) => (
                      <option key={s.value} value={s.value}>{s.label}</option>
                    ))}
                  </Select>
                </Card>
              ))}
            </section>
          );
        })}
      </div>
    </div>
  );
}
