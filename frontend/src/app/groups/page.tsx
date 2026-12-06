import { PageShell } from "@/components/ui/PageShell";
import GuideTarget from "@/components/onboarding/GuideTarget";
import Link from "next/link";
import { unstable_cache } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createPublicClient } from "@/lib/supabase/public";
import type { Database } from "@/types/database";
import { getPlusGroupIds } from "@/lib/plus.server";
import GroupsListClient from "./GroupsListClient";
import ComingUpStrip from "./ComingUpStrip";

type Group = Database["public"]["Tables"]["groups"]["Row"];
type OwnSubmission = Pick<Group, "id" | "slug" | "name" | "status" | "image_url">;

// Public, RLS-open data shared across all visitors — bounds these two
// (currently unfiltered, whole-table) queries to once per 30s regardless of
// traffic instead of once per page view.
const ACTIVITY_WINDOW_DAYS = 30;

const getGroupsListData = unstable_cache(
  async () => {
    const supabase = createPublicClient();
    const activitySince = new Date(Date.now() - ACTIVITY_WINDOW_DAYS * 24 * 60 * 60 * 1000).toISOString();
    const [{ data: groupsData }, { data: membersData }, { data: eventsData }, { data: recentContributionsData }] =
      await Promise.all([
        supabase.from("groups").select("*").order("created_at", { ascending: false }),
        supabase.from("group_members").select("group_id, user_id"),
        supabase
          .from("cleanups")
          .select("id, group_id, title, scheduled_start")
          .eq("is_group_event", true)
          .neq("status", "cancelled")
          .gt("scheduled_start", new Date().toISOString())
          .order("scheduled_start", { ascending: true }),
        supabase.from("contributions").select("group_id").not("group_id", "is", null).gt("submitted_at", activitySince),
      ]);

    const eventIds = (eventsData ?? []).map((e) => e.id);
    const { data: cohostsData } = eventIds.length
      ? await supabase.from("cleanup_event_cohosts").select("cleanup_id, group_id").in("cleanup_id", eventIds)
      : { data: [] as { cleanup_id: string; group_id: string }[] };

    return {
      groups: (groupsData ?? []) as Group[],
      members: membersData ?? ([] as { group_id: string; user_id: string }[]),
      events:
        eventsData ?? ([] as { id: string; group_id: string | null; title: string; scheduled_start: string | null }[]),
      cohosts: cohostsData ?? ([] as { cleanup_id: string; group_id: string }[]),
      recentContributions: recentContributionsData ?? ([] as { group_id: string | null }[]),
    };
  },
  ["groups-list-data"],
  { revalidate: 30 }
);

export default async function GroupsPage() {
  const supabase = await createClient();

  const [{ data: { user } }, plusGroupIds, { groups: groupsData, members: membersData, events: eventsData, cohosts: cohostsData, recentContributions: recentContributionsData }] = await Promise.all([
    supabase.auth.getUser(),
    getPlusGroupIds(),
    getGroupsListData(),
  ]);

  const canCreateGroup = !!user;
  let ownSubmissions: OwnSubmission[] = [];
  if (user) {
    const { data: submissions } = await supabase
      .from("groups")
      .select("id, slug, name, status, image_url")
      .eq("created_by", user.id)
      .neq("status", "approved");
    ownSubmissions = submissions ?? [];
  }

  const groups = (groupsData ?? []) as Group[];

  const memberCountByGroup: Record<string, number> = {};
  const userGroupIds: string[] = [];
  const userGroupIdSet = new Set<string>();
  for (const m of membersData ?? []) {
    memberCountByGroup[m.group_id] = (memberCountByGroup[m.group_id] ?? 0) + 1;
    if (user && m.user_id === user.id && !userGroupIdSet.has(m.group_id)) {
      userGroupIdSet.add(m.group_id);
      userGroupIds.push(m.group_id);
    }
  }

  const upcomingEventCountByGroup: Record<string, number> = {};
  for (const e of eventsData ?? []) {
    if (!e.group_id) continue;
    upcomingEventCountByGroup[e.group_id] = (upcomingEventCountByGroup[e.group_id] ?? 0) + 1;
  }
  for (const c of cohostsData ?? []) {
    upcomingEventCountByGroup[c.group_id] = (upcomingEventCountByGroup[c.group_id] ?? 0) + 1;
  }

  // Next few events across all groups for the "Coming up" strip (events are
  // already sorted soonest-first by the query).
  const groupById = new Map(groups.map((g) => [g.id, g]));
  const comingUp = (eventsData ?? [])
    .filter((e) => e.group_id && groupById.has(e.group_id))
    .slice(0, 8)
    .map((e) => {
      const g = groupById.get(e.group_id!)!;
      return {
        id: e.id,
        title: e.title,
        scheduledStart: e.scheduled_start,
        groupName: g.name,
        groupImageUrl: g.image_url,
      };
    });

  const recentContributionCountByGroup: Record<string, number> = {};
  for (const c of recentContributionsData ?? []) {
    if (!c.group_id) continue;
    recentContributionCountByGroup[c.group_id] = (recentContributionCountByGroup[c.group_id] ?? 0) + 1;
  }

  // Sort by a simple recent-activity score (last-30-day contributions weighted
  // higher than upcoming events, since it's a stronger active-group signal),
  // falling back to created_at desc (the query's default order) via Array.sort's
  // stability when scores tie.
  const activityScore = (g: Group) =>
    (recentContributionCountByGroup[g.id] ?? 0) * 2 + (upcomingEventCountByGroup[g.id] ?? 0);
  groups.sort((a, b) => activityScore(b) - activityScore(a));

  return (
    <PageShell width="wide">
      <div className="mb-4 sm:mb-10 flex flex-wrap sm:flex-nowrap items-center sm:items-end justify-between gap-x-4 gap-y-1">
        <div className="contents sm:block">
          <h1 className="font-display font-extrabold text-3xl sm:text-4xl tracking-tight text-zinc-100 flex-1 sm:flex-none">
            Groups
          </h1>
          <p className="order-last w-full sm:w-auto text-zinc-400 sm:mt-2 text-xs sm:text-sm max-w-md leading-snug sm:leading-relaxed">
            {groups.length} group{groups.length !== 1 ? "s" : ""}<span>. Join one to log cleanups together, see your group's impact together and show up on the group leaderboard.</span>
          </p>
        </div>
        {canCreateGroup && (
          <Link
            href="/groups/apply"
            className="shrink-0 inline-flex items-center min-h-11 px-5 py-2 bg-zinc-100 hover:bg-white text-zinc-900 text-sm font-bold rounded-full transition-[background-color,transform] duration-150 active:scale-[0.96] touch-manipulation"
          >
            <span className="sm:hidden">+ Add group</span>
            <span className="hidden sm:inline">Add Your Group</span>
          </Link>
        )}
      </div>

      {ownSubmissions.length > 0 && (
        <div className="mb-8 rounded-[20px] bg-amber-950/20 p-5">
          <h2 className="text-xs font-bold text-amber-400 uppercase tracking-wider mb-3">
            Your submission{ownSubmissions.length !== 1 ? "s" : ""}
          </h2>
          <div className="space-y-2">
            {ownSubmissions.map((g) => (
              <Link
                key={g.id}
                href={`/groups/${g.slug}`}
                className="flex items-center gap-3 rounded-2xl bg-zinc-900 px-3 py-2 transition-[background-color,transform] duration-150 hover:bg-zinc-800 active:scale-[0.98] touch-manipulation"
              >
                <div className="w-8 h-8 rounded-full bg-zinc-800 border border-zinc-700 overflow-hidden shrink-0 flex items-center justify-center">
                  {g.image_url ? (
                    <img src={g.image_url} alt={g.name} className="w-full h-full object-cover" />
                  ) : (
                    <span className="text-xs font-bold text-zinc-300">{(g.name || "?")[0].toUpperCase()}</span>
                  )}
                </div>
                <span className="flex-1 text-sm font-semibold text-zinc-200">{g.name}</span>
                <span
                  className={`text-xs font-semibold px-2 py-0.5 rounded-full border ${
                    g.status === "pending"
                      ? "bg-amber-900/60 text-amber-400 border-amber-800"
                      : "bg-red-900/60 text-red-400 border-red-800"
                  }`}
                >
                  {g.status === "pending" ? "Pending review" : "Rejected"}
                </span>
              </Link>
            ))}
          </div>
        </div>
      )}

      {comingUp.length > 0 ? (
        <GuideTarget guide="group_event" note="Open an event, RSVP, then check in when you get there.">
          <ComingUpStrip events={comingUp} />
        </GuideTarget>
      ) : (
        <GuideTarget guide="group_event" note="Group events are listed on each group's page. Open a group to find one.">
          {null}
        </GuideTarget>
      )}

      {groups.length === 0 ? (
        <div className="text-center py-28 text-zinc-600">
                    <p className="font-semibold text-zinc-500">No groups yet.</p>
          {canCreateGroup && (
            <p className="text-sm mt-1">
              <Link href="/groups/apply" className="text-emerald-400 hover:text-emerald-300 active:text-emerald-300 transition-colors duration-150">
                Add the first one.
              </Link>
            </p>
          )}
        </div>
      ) : (
        <GroupsListClient
          groups={groups}
          memberCountByGroup={memberCountByGroup}
          upcomingEventCountByGroup={upcomingEventCountByGroup}
          userGroupIds={userGroupIds}
          plusGroupIds={plusGroupIds}
          isLoggedIn={!!user}
        />
      )}
    </PageShell>
  );
}
