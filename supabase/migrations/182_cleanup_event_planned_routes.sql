-- Multiple planned routes for large group cleanup events: the organizer draws several
-- lines, and each attendee ends up on one of them (self pick, auto, or moved by an
-- organizer). Purely additive; events with no planned routes keep using cleanups.route.
-- "Planned route" is deliberately distinct from the GPS routes attendees record.

CREATE TABLE cleanup_event_planned_routes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cleanup_id uuid NOT NULL REFERENCES cleanups(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
  color text NOT NULL,
  sort_order int NOT NULL DEFAULT 0,
  route GEOGRAPHY(LINESTRING, 4326) NOT NULL,
  capacity int CHECK (capacity > 0),
  leader_user_id uuid REFERENCES profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (cleanup_id, id)
);

CREATE INDEX cleanup_event_planned_routes_route_idx
  ON cleanup_event_planned_routes USING GIST (route);

-- A separate table rather than a column on cleanup_rsvps: the RSVP self-update policy
-- (034) has no column restrictions, so a column there would let an attendee bypass the
-- assignment mode and capacity rules with a direct client write.
CREATE TABLE cleanup_event_route_assignments (
  cleanup_id uuid NOT NULL REFERENCES cleanups(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  planned_route_id uuid NOT NULL,
  assigned_by text NOT NULL CHECK (assigned_by IN ('self', 'organizer', 'auto')),
  -- Set when someone joined a friend's route at check-in; used to cap the group size.
  joined_friend_id uuid REFERENCES profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (cleanup_id, user_id),
  -- Composite so an assignment can never point at another event's route.
  FOREIGN KEY (cleanup_id, planned_route_id)
    REFERENCES cleanup_event_planned_routes (cleanup_id, id) ON DELETE CASCADE
);

CREATE INDEX cleanup_event_route_assignments_route_idx
  ON cleanup_event_route_assignments (planned_route_id);

ALTER TABLE cleanups ADD COLUMN route_assignment_mode text NOT NULL DEFAULT 'self'
  CHECK (route_assignment_mode IN ('self', 'auto'));

-- Read-only to clients; every write goes through the API, which checks permissions.
ALTER TABLE cleanup_event_planned_routes ENABLE ROW LEVEL SECURITY;
ALTER TABLE cleanup_event_route_assignments ENABLE ROW LEVEL SECURITY;

CREATE POLICY "cleanup_event_planned_routes_select" ON cleanup_event_planned_routes
  FOR SELECT USING (true);
CREATE POLICY "cleanup_event_route_assignments_select" ON cleanup_event_route_assignments
  FOR SELECT USING (true);
