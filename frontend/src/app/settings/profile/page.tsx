import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import BackButton from "@/components/ui/BackButton";
import GuideTarget from "@/components/onboarding/GuideTarget";
import ProfileEditForm from "./ProfileEditForm";

export default async function ProfileSettingsPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: profile } = await supabase
    .schema("public")
    .from("profiles")
    .select("id, username, display_name, bio, avatar_url, home_area, usage_reasons, interests")
    .eq("id", user.id)
    .single();

  if (!profile) redirect("/login");

  return (
    <main className="max-w-lg mx-auto px-4 sm:px-6 py-10 w-full">
      <BackButton href={`/users/${encodeURIComponent(profile.username)}`} label="Back to profile" className="mb-1" />
      <div className="mb-8">
        <h1 className="font-display font-extrabold text-xl text-zinc-100">Edit profile</h1>
        <p className="mt-1 text-sm text-zinc-500">@{profile.username}</p>
      </div>

      <GuideTarget guide="complete_profile" scrollTop note="Fill in the empty items, then save.">
        <div className="rounded-[20px] bg-zinc-900 p-6">
          <ProfileEditForm
            userId={profile.id}
            username={profile.username}
            displayName={profile.display_name}
            bio={profile.bio}
            avatarUrl={profile.avatar_url}
            homeArea={profile.home_area}
            usageReasons={profile.usage_reasons ?? []}
            interests={profile.interests ?? []}
          />
        </div>
      </GuideTarget>
    </main>
  );
}
