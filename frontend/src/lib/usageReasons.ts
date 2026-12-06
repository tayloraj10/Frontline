/** Why someone is on Frontline. Stored as keys in profiles.usage_reasons. Ordered by how likely people are to pick each. */
export const USAGE_REASONS = [
  { key: "join_events", label: "Join group cleanups" },
  { key: "track_data", label: "Log and track cleanup data" },
  { key: "compete", label: "Compete on leaderboards" },
  { key: "earn_rewards", label: "Earn rewards from local businesses" },
  { key: "get_paid", label: "Get paid for cleaning" },
  { key: "run_group", label: "Run a group" },
  { key: "hire_cleaners", label: "Hire people for cleanups" },
  { key: "sponsor_cleanups", label: "Sponsor cleanups" },
];

/** Which causes someone cares about most. Stored as keys in profiles.interests. */
export const INTERESTS = [
  { key: "litter", label: "Neighborhood beautification" },
  { key: "dumping", label: "Illegal dumping" },
  { key: "plastic", label: "Plastic pollution" },
  { key: "waterways", label: "Polluted waterways and shores" },
  { key: "sanitation", label: "Health and sanitation" },
  { key: "recycling", label: "Recycling and composting" },
  { key: "wildlife", label: "Wildlife harmed by trash" },
  { key: "solarpunk", label: "Living a solarpunk lifestyle" },
];
