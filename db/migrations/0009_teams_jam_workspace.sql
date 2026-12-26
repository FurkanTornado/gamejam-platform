CREATE TABLE event_creative_input_settings (
  event_id bigint PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
  inputs jsonb NOT NULL DEFAULT '[{"kind":"concept","count":2},{"kind":"color","count":2},{"kind":"sentence","count":1}]'::jsonb,
  deadline timestamptz,
  revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (jsonb_typeof(inputs) = 'array')
);

CREATE TABLE event_team_settings (
  event_id bigint PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
  team_count integer NOT NULL DEFAULT 1 CHECK (team_count BETWEEN 1 AND 100),
  min_members integer NOT NULL DEFAULT 1 CHECK (min_members BETWEEN 1 AND 100),
  max_members integer NOT NULL DEFAULT 6 CHECK (max_members BETWEEN 1 AND 100),
  min_programmers integer NOT NULL DEFAULT 0 CHECK (min_programmers BETWEEN 0 AND 100),
  min_designers integer NOT NULL DEFAULT 0 CHECK (min_designers BETWEEN 0 AND 100),
  role_categories jsonb NOT NULL DEFAULT '{}'::jsonb,
  revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (min_members <= max_members),
  CHECK (jsonb_typeof(role_categories) = 'object')
);

CREATE TABLE event_team_role_overrides (
  event_id bigint NOT NULL,
  user_id text NOT NULL,
  membership_role_code text NOT NULL DEFAULT 'participant' CHECK (membership_role_code = 'participant'),
  role_type text NOT NULL CHECK (role_type IN ('programmer','designer','other')),
  assigned_by text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (event_id,user_id),
  FOREIGN KEY (event_id,user_id,membership_role_code)
    REFERENCES event_memberships(event_id,user_id,role_code) ON DELETE CASCADE
);

CREATE TABLE team_previews (
  id uuid PRIMARY KEY,
  event_id bigint NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  created_by text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  fingerprint text NOT NULL CHECK (fingerprint ~ '^[a-f0-9]{64}$'),
  assignments jsonb NOT NULL CHECK (jsonb_typeof(assignments) = 'array'),
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  consumed_at timestamptz
);
CREATE INDEX team_previews_event_created_idx ON team_previews(event_id,created_at DESC);

CREATE TABLE event_teams (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id bigint NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  generation integer NOT NULL CHECK (generation > 0),
  distribution_reason text NOT NULL DEFAULT '' CHECK (length(distribution_reason) <= 1000),
  name text NOT NULL DEFAULT '' CHECK (length(name) <= 100),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 500),
  emblem_shape text NOT NULL DEFAULT 'circle' CHECK (emblem_shape IN ('circle','diamond','hexagon','star')),
  emblem_color text NOT NULL DEFAULT '#635bff' CHECK (emblem_color ~ '^#[0-9a-fA-F]{6}$'),
  active boolean NOT NULL DEFAULT true,
  created_by text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ended_at timestamptz,
  UNIQUE(event_id,id),
  CHECK ((active AND ended_at IS NULL) OR (NOT active AND ended_at IS NOT NULL))
);
CREATE INDEX event_teams_event_generation_idx ON event_teams(event_id,generation,active);

CREATE TABLE event_team_memberships (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id bigint NOT NULL,
  team_id bigint NOT NULL,
  user_id text NOT NULL,
  membership_role_code text NOT NULL DEFAULT 'participant' CHECK (membership_role_code = 'participant'),
  role_type text NOT NULL CHECK (role_type IN ('programmer','designer','other')),
  active boolean NOT NULL DEFAULT true,
  joined_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ended_at timestamptz,
  ended_by text REFERENCES "user"(id) ON DELETE SET NULL,
  end_reason text NOT NULL DEFAULT '',
  FOREIGN KEY (event_id,team_id) REFERENCES event_teams(event_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (event_id,user_id,membership_role_code) REFERENCES event_memberships(event_id,user_id,role_code) ON DELETE RESTRICT,
  CHECK ((active AND ended_at IS NULL) OR (NOT active AND ended_at IS NOT NULL)),
  CHECK (length(end_reason) <= 1000)
);
CREATE UNIQUE INDEX event_team_memberships_one_active_team ON event_team_memberships(event_id,user_id) WHERE active;
CREATE INDEX event_team_memberships_team_active_idx ON event_team_memberships(event_id,team_id,active,user_id);

CREATE TABLE event_team_change_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id bigint NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  actor_user_id text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  from_team_id bigint,
  to_team_id bigint,
  reason text NOT NULL CHECK (btrim(reason) <> '' AND length(reason) <= 1000),
  changed_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (event_id,from_team_id) REFERENCES event_teams(event_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (event_id,to_team_id) REFERENCES event_teams(event_id,id) ON DELETE RESTRICT
);

CREATE TABLE event_team_input_responses (
  event_id bigint NOT NULL,
  user_id text NOT NULL,
  membership_role_code text NOT NULL DEFAULT 'participant' CHECK (membership_role_code = 'participant'),
  values jsonb NOT NULL CHECK (jsonb_typeof(values) = 'array'),
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(event_id,user_id),
  FOREIGN KEY (event_id,user_id,membership_role_code) REFERENCES event_memberships(event_id,user_id,role_code) ON DELETE CASCADE
);

CREATE TABLE event_jam_settings (
  event_id bigint PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
  theme text NOT NULL DEFAULT '' CHECK (length(theme) <= 200),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 5000),
  rules text NOT NULL DEFAULT '' CHECK (length(rules) <= 10000),
  opens_at timestamptz,
  starts_at timestamptz,
  ends_at timestamptz,
  extension_revision bigint NOT NULL DEFAULT 0 CHECK (extension_revision >= 0),
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (starts_at IS NULL OR ends_at IS NULL OR ends_at > starts_at)
);
CREATE TABLE event_jam_extension_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id bigint NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  previous_end timestamptz,
  next_end timestamptz NOT NULL,
  reason text NOT NULL CHECK (btrim(reason) <> '' AND length(reason) <= 1000),
  actor_user_id text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  extended_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE event_team_tasks (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id bigint NOT NULL,
  team_id bigint NOT NULL,
  title text NOT NULL CHECK (btrim(title) <> '' AND length(title) <= 200),
  assignee_user_id text,
  status text NOT NULL DEFAULT 'todo' CHECK (status IN ('todo','doing','done')),
  created_by text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (event_id,team_id) REFERENCES event_teams(event_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (assignee_user_id) REFERENCES "user"(id) ON DELETE RESTRICT
);
CREATE INDEX event_team_tasks_team_idx ON event_team_tasks(event_id,team_id,status,id);

CREATE TABLE event_team_devlogs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id bigint NOT NULL,
  team_id bigint NOT NULL,
  author_user_id text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  body text NOT NULL CHECK (btrim(body) <> '' AND length(body) <= 5000),
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (event_id,team_id) REFERENCES event_teams(event_id,id) ON DELETE RESTRICT
);
CREATE INDEX event_team_devlogs_team_time_idx ON event_team_devlogs(event_id,team_id,created_at DESC);

CREATE TABLE event_team_repositories (
  event_id bigint NOT NULL,
  team_id bigint NOT NULL,
  url text NOT NULL CHECK (url ~ '^https://github\.com/[A-Za-z0-9_.-]{1,39}/[A-Za-z0-9_.-]{1,100}$'),
  CHECK (split_part(url,'/',4) !~ '^[.]+$' AND split_part(url,'/',5) !~ '^[.]+$'),
  updated_by text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(event_id,team_id),
  FOREIGN KEY (event_id,team_id) REFERENCES event_teams(event_id,id) ON DELETE RESTRICT
);

CREATE TABLE event_support_tickets (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id bigint NOT NULL,
  team_id bigint NOT NULL,
  opened_by text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  assigned_to text REFERENCES "user"(id) ON DELETE SET NULL,
  subject text NOT NULL CHECK (btrim(subject) <> '' AND length(subject) <= 200),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  closed_at timestamptz,
  FOREIGN KEY(event_id,team_id) REFERENCES event_teams(event_id,id) ON DELETE RESTRICT,
  CHECK ((status = 'open' AND closed_at IS NULL) OR (status = 'closed' AND closed_at IS NOT NULL))
);
CREATE TABLE event_support_ticket_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ticket_id bigint NOT NULL REFERENCES event_support_tickets(id) ON DELETE RESTRICT,
  actor_user_id text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  action text NOT NULL CHECK (action IN ('opened','assigned','answered','closed','reopened')),
  value text NOT NULL DEFAULT '' CHECK (length(value) <= 5000),
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX event_support_tickets_event_idx ON event_support_tickets(event_id,status,updated_at DESC);

ALTER TABLE email_outbox DROP CONSTRAINT email_outbox_message_type_check;
ALTER TABLE email_outbox ADD CONSTRAINT email_outbox_message_type_check CHECK (message_type IN
 ('email_verification','application_received','application_updated','student_status_reviewed',
  'selection_accepted','selection_rejected','selection_waitlisted','waitlist_invited',
  'training_schedule_changed','teams_finalized','team_membership_changed','jam_extended'));
ALTER TABLE email_outbox DROP CONSTRAINT email_outbox_mailbox_channel_check;
ALTER TABLE email_outbox ADD CONSTRAINT email_outbox_mailbox_channel_check CHECK (
  (mailbox_channel = 'baun_outlook' AND recipient_email ~ '^[^@\s]+@ogr\.balikesir\.edu\.tr$')
  OR (mailbox_channel = 'baun_student_mail' AND recipient_email ~ '^[^@\s]+@baun\.edu\.tr$')
  OR (mailbox_channel = 'event_notification' AND recipient_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')
);
