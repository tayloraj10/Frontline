"use client";

import { useState } from "react";
import Button from "@/components/ui/Button";
import { Field, Select, TextInput } from "@/components/ui/fields";
import { PIPELINES, STAGES, type Deal, type PipelineKey, type StageKey } from "@/lib/crm";

export default function DealForm({
  deal,
  busy,
  onSubmit,
  onCancel,
}: {
  deal?: Deal;
  busy: boolean;
  onSubmit: (values: Omit<Deal, "id">) => void;
  onCancel: () => void;
}) {
  const [pipeline, setPipeline] = useState<PipelineKey>(deal?.pipeline ?? "funding");
  const [stage, setStage] = useState<StageKey>(deal?.stage ?? "lead");
  const [title, setTitle] = useState(deal?.title ?? "");
  const [amount, setAmount] = useState(deal?.amount_cents != null ? String(deal.amount_cents / 100) : "");
  const [nextStep, setNextStep] = useState(deal?.next_step ?? "");

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit({
          pipeline,
          stage,
          title: title.trim(),
          amount_cents: amount ? Math.round(Number(amount) * 100) : null,
          next_step: nextStep.trim() || null,
        });
      }}
    >
      <Field label="What is it?">
        <TextInput value={title} maxLength={200} placeholder="e.g. Spring grant application" onChange={(e) => setTitle(e.target.value)} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Pipeline">
          <Select value={pipeline} onChange={(e) => setPipeline(e.target.value as PipelineKey)}>
            {PIPELINES.map((p) => (
              <option key={p.value} value={p.value}>{p.label}</option>
            ))}
          </Select>
        </Field>
        <Field label="Stage">
          <Select value={stage} onChange={(e) => setStage(e.target.value as StageKey)}>
            {STAGES.map((s) => (
              <option key={s.value} value={s.value}>{s.label}</option>
            ))}
          </Select>
        </Field>
        <Field label="Amount ($)" optional>
          <TextInput type="number" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
      </div>
      <Field label="Next step" optional>
        <TextInput value={nextStep} maxLength={500} onChange={(e) => setNextStep(e.target.value)} />
      </Field>
      <div className="flex gap-2">
        <Button type="submit" loading={busy} disabled={!title.trim()}>Save</Button>
        <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}
