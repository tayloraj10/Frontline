"use client";

import { useState, useSyncExternalStore } from "react";
import { ChoiceChips } from "@/components/ui/fields";
import Spinner from "@/components/ui/Spinner";
import PeopleTab from "./PeopleTab";
import PipelineTab from "./PipelineTab";
import TasksTab from "./TasksTab";

type Tab = "people" | "tasks" | "pipeline";

const TABS: { value: Tab; label: string }[] = [
  { value: "people", label: "People" },
  { value: "tasks", label: "Follow-ups" },
  { value: "pipeline", label: "Pipeline" },
];

const noSubscribe = () => () => {};

/** Renders the tabs in the browser only, so they can start from what sessionStorage remembers. */
export default function CrmView() {
  const inBrowser = useSyncExternalStore(noSubscribe, () => true, () => false);
  return inBrowser ? <CrmTabs /> : <Spinner />;
}

function CrmTabs() {
  // Remembered so that coming back from a person's page lands on the same tab.
  const [tab, setTab] = useState<Tab>(() => (sessionStorage.getItem("crm.tab") as Tab) || "people");
  const choose = (next: Tab) => {
    sessionStorage.setItem("crm.tab", next);
    setTab(next);
  };

  return (
    <div className="flex flex-col gap-5">
      <ChoiceChips value={tab} options={TABS} onChange={choose} />
      {tab === "people" && <PeopleTab />}
      {tab === "tasks" && <TasksTab />}
      {tab === "pipeline" && <PipelineTab />}
    </div>
  );
}
