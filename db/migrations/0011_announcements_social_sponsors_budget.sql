-- M01-W05-G02-P01: Announcements, reminders, social wall, sponsors, inventory, catering, budget, and organizer tasks.
-- Note: 0012 is reserved for jury work (W05-G01).

-- 1. Extend email_outbox message types for announcements and reminders (jury_deadline reserved for W05-G01).
ALTER TABLE email_outbox DROP CONSTRAINT email_outbox_message_type_check;
ALTER TABLE email_outbox ADD CONSTRAINT email_outbox_message_type_check CHECK (message_type IN (
  'email_verification', 'application_received', 'application_updated', 'student_status_reviewed',
  'selection_accepted', 'selection_rejected', 'selection_waitlisted', 'waitlist_invited',
  'training_schedule_changed', 'teams_finalized', 'team_membership_changed', 'jam_extended',
  'game_published', 'game_unpublished',
  'event_announcement',
  'reminder_application_deadline', 'reminder_participation_deadline',
  'reminder_training_start', 'reminder_game_submission_deadline', 'reminder_jury_deadline'
));

-- Withdrawn announcements and recipients who lost access cancel their unsent messages.
ALTER TABLE email_outbox ADD COLUMN recipient_user_id text REFERENCES "user"(id) ON DELETE SET NULL;
ALTER TABLE email_outbox DROP CONSTRAINT email_outbox_status_check;
ALTER TABLE email_outbox ADD CONSTRAINT email_outbox_status_check
  CHECK (status IN ('pending', 'processing', 'sent', 'retry_scheduled', 'failed', 'cancelled'));

-- 2. Shared DB-backed rate limit ledger (single policy defined in application code).
CREATE TABLE event_action_rate_limits (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id bigint NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  action_kind text NOT NULL CHECK (action_kind IN (
    'social_post', 'social_comment', 'social_report', 'social_upload', 'announcement_dispatch'
  )),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX event_action_rate_limits_lookup_idx
  ON event_action_rate_limits (event_id, user_id, action_kind, created_at DESC);

-- 3. Announcements, immutable history, read receipts, and configurable reminders.
CREATE TABLE event_announcements (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id bigint NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (btrim(title) <> '' AND length(title) <= 200),
  body text NOT NULL CHECK (btrim(body) <> '' AND length(body) <= 8000),
  target_roles text[] NOT NULL CHECK (
    cardinality(target_roles) > 0
    AND target_roles <@ ARRAY['organizer','instructor','assistant','jury','participant','applicant']::text[]
  ),
  status text NOT NULL CHECK (status IN ('draft','scheduled','published','cancelled','withdrawn')),
  scheduled_for timestamptz,
  published_at timestamptz,
  withdrawn_at timestamptz,
  withdrawn_by text REFERENCES "user"(id) ON DELETE RESTRICT,
  withdraw_reason text NOT NULL DEFAULT '' CHECK (length(withdraw_reason) <= 1000),
  cancelled_at timestamptz,
  cancelled_by text REFERENCES "user"(id) ON DELETE RESTRICT,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_by text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (event_id, id),
  CHECK (status <> 'scheduled' OR scheduled_for IS NOT NULL),
  CHECK (status <> 'published' OR published_at IS NOT NULL),
  CHECK (
    (status = 'withdrawn' AND withdrawn_at IS NOT NULL AND withdrawn_by IS NOT NULL AND btrim(withdraw_reason) <> '' AND published_at IS NOT NULL)
    OR (status <> 'withdrawn' AND withdrawn_at IS NULL AND withdrawn_by IS NULL)
  ),
  CHECK (
    (status = 'cancelled' AND cancelled_at IS NOT NULL AND cancelled_by IS NOT NULL)
    OR (status <> 'cancelled' AND cancelled_at IS NULL AND cancelled_by IS NULL)
  )
);
CREATE INDEX event_announcements_event_vis_idx
  ON event_announcements (event_id, status, scheduled_for, published_at, id DESC);

CREATE FUNCTION guard_event_announcements_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  already_live boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status IN ('published', 'withdrawn')
       OR (OLD.status = 'scheduled' AND OLD.scheduled_for <= clock_timestamp()) THEN
      RAISE EXCEPTION 'published or withdrawn announcements cannot be deleted';
    END IF;
    RETURN OLD;
  END IF;

  IF NEW.event_id IS DISTINCT FROM OLD.event_id
     OR NEW.created_by IS DISTINCT FROM OLD.created_by
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'announcement identity fields are immutable';
  END IF;

  already_live := OLD.status IN ('published', 'withdrawn')
    OR (OLD.status = 'scheduled' AND OLD.scheduled_for <= clock_timestamp());

  IF already_live THEN
    IF OLD.status = 'withdrawn' THEN
      RAISE EXCEPTION 'withdrawn announcements cannot be modified';
    END IF;
    IF NEW.status <> 'withdrawn' THEN
      RAISE EXCEPTION 'published announcements can only be withdrawn';
    END IF;
    IF NEW.title IS DISTINCT FROM OLD.title
       OR NEW.body IS DISTINCT FROM OLD.body
       OR NEW.target_roles IS DISTINCT FROM OLD.target_roles
       OR NEW.scheduled_for IS DISTINCT FROM OLD.scheduled_for THEN
      RAISE EXCEPTION 'published announcement text and audience are immutable';
    END IF;
    IF NEW.published_at IS NULL THEN
      NEW.published_at := COALESCE(OLD.published_at, OLD.scheduled_for, clock_timestamp());
    END IF;
  END IF;

  RETURN NEW;
END;
$$;
CREATE TRIGGER event_announcements_immutable_guard
  BEFORE UPDATE OR DELETE ON event_announcements
  FOR EACH ROW EXECUTE FUNCTION guard_event_announcements_immutable();

CREATE TABLE event_announcement_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id bigint NOT NULL,
  announcement_id bigint NOT NULL,
  action text NOT NULL CHECK (action IN ('created','updated','published','cancelled','withdrawn')),
  actor_user_id text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  reason text NOT NULL DEFAULT '' CHECK (length(reason) <= 1000),
  before_data jsonb,
  after_data jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (event_id, announcement_id) REFERENCES event_announcements(event_id, id) ON DELETE RESTRICT
);
CREATE INDEX event_announcement_history_idx
  ON event_announcement_history (event_id, announcement_id, created_at DESC, id DESC);

CREATE TABLE event_announcement_reads (
  event_id bigint NOT NULL,
  announcement_id bigint NOT NULL,
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  read_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (announcement_id, user_id),
  FOREIGN KEY (event_id, announcement_id) REFERENCES event_announcements(event_id, id) ON DELETE CASCADE
);
CREATE INDEX event_announcement_reads_user_idx
  ON event_announcement_reads (event_id, user_id, read_at DESC);

CREATE TABLE event_reminder_settings (
  event_id bigint NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  reminder_type text NOT NULL CHECK (reminder_type IN (
    'application_deadline',
    'participation_deadline',
    'training_start',
    'game_submission_deadline',
    'jury_deadline'
  )),
  enabled boolean NOT NULL DEFAULT false,
  lead_minutes integer NOT NULL CHECK (lead_minutes BETWEEN 15 AND 43200),
  subject_template text NOT NULL CHECK (btrim(subject_template) <> '' AND length(subject_template) <= 200),
  body_template text NOT NULL CHECK (btrim(body_template) <> '' AND length(body_template) <= 4000),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  updated_by text REFERENCES "user"(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (event_id, reminder_type)
);

-- 4. Social wall, private media storage metadata, reports, and immutable moderation history.
CREATE TABLE social_posts (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id bigint NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  author_user_id text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  caption text NOT NULL DEFAULT '' CHECK (length(caption) <= 3000),
  album text NOT NULL DEFAULT '' CHECK (length(album) <= 100),
  video_url text CHECK (
    video_url IS NULL
    OR (length(video_url) <= 500 AND video_url ~ '^https://[^[:space:]]+$')
  ),
  visibility text NOT NULL DEFAULT 'event_members' CHECK (visibility IN ('public','event_members')),
  moderation_status text NOT NULL DEFAULT 'visible' CHECK (moderation_status IN ('visible','hidden')),
  hidden_at timestamptz,
  hidden_by text REFERENCES "user"(id) ON DELETE RESTRICT,
  hidden_reason text NOT NULL DEFAULT '' CHECK (length(hidden_reason) <= 1000),
  deleted_at timestamptz,
  deleted_by text REFERENCES "user"(id) ON DELETE RESTRICT,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (event_id, id),
  CHECK (
    (moderation_status = 'hidden' AND hidden_at IS NOT NULL AND hidden_by IS NOT NULL AND btrim(hidden_reason) <> '')
    OR (moderation_status = 'visible' AND hidden_at IS NULL AND hidden_by IS NULL)
  ),
  CHECK ((deleted_at IS NULL) = (deleted_by IS NULL))
);
CREATE INDEX social_posts_event_feed_idx
  ON social_posts (event_id, created_at DESC, id DESC)
  WHERE deleted_at IS NULL;
CREATE INDEX social_posts_event_album_idx
  ON social_posts (event_id, album, created_at DESC, id DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE social_media_files (
  id uuid PRIMARY KEY,
  event_id bigint NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  uploaded_by text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  purpose text NOT NULL CHECK (purpose IN ('post_photo','sponsor_logo')),
  post_id bigint,
  original_name text NOT NULL CHECK (btrim(original_name) <> '' AND length(original_name) <= 255),
  storage_relative_path text NOT NULL UNIQUE CHECK (storage_relative_path ~ '^[a-f0-9]{32}\.img$'),
  detected_mime_type text NOT NULL CHECK (detected_mime_type IN ('image/png','image/jpeg','image/webp')),
  byte_size bigint NOT NULL CHECK (byte_size > 0 AND byte_size <= 5242880),
  width integer CHECK (width IS NULL OR (width BETWEEN 1 AND 12000)),
  height integer CHECK (height IS NULL OR (height BETWEEN 1 AND 12000)),
  sha256 text NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  scan_status text NOT NULL CHECK (scan_status IN ('pending','clean','rejected','error')),
  scan_adapter text NOT NULL,
  scan_detail text NOT NULL DEFAULT '',
  sort_order integer NOT NULL DEFAULT 0 CHECK (sort_order BETWEEN 0 AND 10),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (event_id, id),
  FOREIGN KEY (event_id, post_id) REFERENCES social_posts(event_id, id) ON DELETE SET NULL,
  CHECK (purpose = 'post_photo' OR post_id IS NULL)
);
CREATE INDEX social_media_files_post_idx
  ON social_media_files (event_id, post_id, sort_order, created_at);
CREATE INDEX social_media_files_uploader_idx
  ON social_media_files (event_id, uploaded_by, purpose, created_at DESC);

CREATE TABLE social_post_user_tags (
  event_id bigint NOT NULL,
  post_id bigint NOT NULL,
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (post_id, user_id),
  FOREIGN KEY (event_id, post_id) REFERENCES social_posts(event_id, id) ON DELETE CASCADE
);

CREATE TABLE social_post_team_tags (
  event_id bigint NOT NULL,
  post_id bigint NOT NULL,
  team_id bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (post_id, team_id),
  FOREIGN KEY (event_id, post_id) REFERENCES social_posts(event_id, id) ON DELETE CASCADE,
  FOREIGN KEY (event_id, team_id) REFERENCES event_teams(event_id, id) ON DELETE CASCADE
);

CREATE TABLE social_post_likes (
  event_id bigint NOT NULL,
  post_id bigint NOT NULL,
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (post_id, user_id),
  FOREIGN KEY (event_id, post_id) REFERENCES social_posts(event_id, id) ON DELETE CASCADE
);

CREATE TABLE social_post_comments (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id bigint NOT NULL,
  post_id bigint NOT NULL,
  author_user_id text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  body text NOT NULL CHECK (btrim(body) <> '' AND length(body) <= 2000),
  moderation_status text NOT NULL DEFAULT 'visible' CHECK (moderation_status IN ('visible','hidden')),
  hidden_at timestamptz,
  hidden_by text REFERENCES "user"(id) ON DELETE RESTRICT,
  hidden_reason text NOT NULL DEFAULT '' CHECK (length(hidden_reason) <= 1000),
  deleted_at timestamptz,
  deleted_by text REFERENCES "user"(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (event_id, id),
  FOREIGN KEY (event_id, post_id) REFERENCES social_posts(event_id, id) ON DELETE CASCADE,
  CHECK (
    (moderation_status = 'hidden' AND hidden_at IS NOT NULL AND hidden_by IS NOT NULL AND btrim(hidden_reason) <> '')
    OR (moderation_status = 'visible' AND hidden_at IS NULL AND hidden_by IS NULL)
  ),
  CHECK ((deleted_at IS NULL) = (deleted_by IS NULL))
);
CREATE INDEX social_post_comments_post_idx
  ON social_post_comments (event_id, post_id, created_at ASC, id ASC)
  WHERE deleted_at IS NULL;

CREATE TABLE social_content_reports (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id bigint NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  target_type text NOT NULL CHECK (target_type IN ('post','comment')),
  post_id bigint,
  comment_id bigint,
  reporter_user_id text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  reason text NOT NULL CHECK (btrim(reason) <> '' AND length(reason) <= 1000),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','reviewed','dismissed')),
  resolved_by text REFERENCES "user"(id) ON DELETE RESTRICT,
  resolved_at timestamptz,
  resolution_note text NOT NULL DEFAULT '' CHECK (length(resolution_note) <= 1000),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (event_id, post_id) REFERENCES social_posts(event_id, id) ON DELETE CASCADE,
  FOREIGN KEY (event_id, comment_id) REFERENCES social_post_comments(event_id, id) ON DELETE CASCADE,
  CHECK (
    (target_type = 'post' AND post_id IS NOT NULL AND comment_id IS NULL)
    OR (target_type = 'comment' AND comment_id IS NOT NULL AND post_id IS NULL)
  ),
  CHECK ((status = 'open' AND resolved_at IS NULL) OR (status <> 'open' AND resolved_at IS NOT NULL))
);
CREATE INDEX social_content_reports_event_status_idx
  ON social_content_reports (event_id, status, created_at DESC, id DESC);

CREATE TABLE social_moderation_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id bigint NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  target_type text NOT NULL CHECK (target_type IN ('post','comment','report')),
  target_id bigint NOT NULL,
  action text NOT NULL CHECK (action IN (
    'hidden', 'restored', 'report_reviewed', 'report_dismissed', 'post_deleted', 'comment_deleted'
  )),
  actor_user_id text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  reason text NOT NULL CHECK (btrim(reason) <> '' AND length(reason) <= 1000),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX social_moderation_history_event_idx
  ON social_moderation_history (event_id, created_at DESC, id DESC);

-- 5. Sponsors, budget categories, budget items, inventory, allocations, catering, organizer tasks, and audit history.
CREATE TABLE event_budget_categories (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id bigint NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (btrim(name) <> '' AND length(name) <= 100),
  kind text NOT NULL CHECK (kind IN ('income','expense')),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (event_id, id)
);
CREATE UNIQUE INDEX event_budget_categories_unique_name_idx
  ON event_budget_categories (event_id, kind, lower(btrim(name)));

CREATE TABLE event_sponsors (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id bigint NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (btrim(name) <> '' AND length(name) <= 150),
  category text NOT NULL DEFAULT '' CHECK (length(category) <= 100),
  website_url text CHECK (
    website_url IS NULL
    OR (length(website_url) <= 500 AND website_url ~ '^https://[^[:space:]]+$')
  ),
  logo_file_id uuid,
  support_type text NOT NULL CHECK (support_type IN ('cash','in_kind','both')),
  cash_amount_cents bigint NOT NULL DEFAULT 0 CHECK (cash_amount_cents >= 0 AND cash_amount_cents <= 100000000000),
  in_kind_description text NOT NULL DEFAULT '' CHECK (length(in_kind_description) <= 1000),
  in_kind_value_cents bigint NOT NULL DEFAULT 0 CHECK (in_kind_value_cents >= 0 AND in_kind_value_cents <= 100000000000),
  show_on_public_page boolean NOT NULL DEFAULT false,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_by text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (event_id, id),
  FOREIGN KEY (event_id, logo_file_id) REFERENCES social_media_files(event_id, id) ON DELETE RESTRICT,
  CHECK (
    (support_type = 'cash' AND cash_amount_cents > 0 AND in_kind_value_cents = 0)
    OR (support_type = 'in_kind' AND cash_amount_cents = 0 AND btrim(in_kind_description) <> '')
    OR (support_type = 'both' AND cash_amount_cents > 0 AND btrim(in_kind_description) <> '')
  )
);
CREATE INDEX event_sponsors_event_public_idx
  ON event_sponsors (event_id, show_on_public_page, name);

CREATE TABLE event_budget_items (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id bigint NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  category_id bigint,
  direction text NOT NULL CHECK (direction IN ('income','expense')),
  title text NOT NULL CHECK (btrim(title) <> '' AND length(title) <= 200),
  planned_amount_cents bigint NOT NULL DEFAULT 0 CHECK (planned_amount_cents >= 0 AND planned_amount_cents <= 100000000000),
  actual_amount_cents bigint NOT NULL DEFAULT 0 CHECK (actual_amount_cents >= 0 AND actual_amount_cents <= 100000000000),
  item_date date NOT NULL,
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 1000),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_by text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (event_id, category_id) REFERENCES event_budget_categories(event_id, id) ON DELETE RESTRICT
);
CREATE INDEX event_budget_items_event_dir_idx
  ON event_budget_items (event_id, direction, item_date DESC, id DESC);

CREATE TABLE event_inventory_items (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id bigint NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (btrim(name) <> '' AND length(name) <= 150),
  category text NOT NULL DEFAULT '' CHECK (length(category) <= 100),
  total_quantity integer NOT NULL CHECK (total_quantity BETWEEN 1 AND 100000),
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 1000),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (event_id, id)
);

CREATE TABLE event_inventory_allocations (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id bigint NOT NULL,
  inventory_item_id bigint NOT NULL,
  target_type text NOT NULL CHECK (target_type IN ('team','area')),
  team_id bigint,
  area_name text NOT NULL DEFAULT '' CHECK (length(area_name) <= 150),
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 100000),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'allocated' CHECK (status IN ('allocated','returned')),
  returned_at timestamptz,
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 1000),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_by text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (event_id, inventory_item_id) REFERENCES event_inventory_items(event_id, id) ON DELETE CASCADE,
  FOREIGN KEY (event_id, team_id) REFERENCES event_teams(event_id, id) ON DELETE RESTRICT,
  CHECK (ends_at > starts_at),
  CHECK (
    (target_type = 'team' AND team_id IS NOT NULL AND btrim(area_name) = '')
    OR (target_type = 'area' AND team_id IS NULL AND btrim(area_name) <> '')
  ),
  CHECK (
    (status = 'returned' AND returned_at IS NOT NULL)
    OR (status = 'allocated' AND returned_at IS NULL)
  )
);
CREATE INDEX event_inventory_allocations_lookup_idx
  ON event_inventory_allocations (event_id, inventory_item_id, status, starts_at, ends_at);

-- DB-level invariant protecting against overlapping over-allocation even outside the service layer.
CREATE FUNCTION guard_inventory_allocation_capacity() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  max_qty integer;
  peak_used integer;
BEGIN
  IF NEW.status <> 'allocated' THEN
    RETURN NEW;
  END IF;

  SELECT total_quantity INTO max_qty
  FROM event_inventory_items
  WHERE event_id = NEW.event_id AND id = NEW.inventory_item_id
  FOR UPDATE;

  IF max_qty IS NULL THEN
    RAISE EXCEPTION 'inventory item not found for event';
  END IF;

  -- Sweep-line peak concurrent quantity among active overlapping allocations (including NEW).
  WITH relevant AS (
    SELECT a.starts_at, a.ends_at, a.quantity
    FROM event_inventory_allocations a
    WHERE a.event_id = NEW.event_id
      AND a.inventory_item_id = NEW.inventory_item_id
      AND a.status = 'allocated'
      AND (TG_OP = 'INSERT' OR a.id <> NEW.id)
      AND a.starts_at < NEW.ends_at
      AND a.ends_at > NEW.starts_at
    UNION ALL
    SELECT NEW.starts_at, NEW.ends_at, NEW.quantity
  ),
  events_pts AS (
    SELECT starts_at AS ts, quantity AS delta FROM relevant
    UNION ALL
    SELECT ends_at AS ts, -quantity AS delta FROM relevant
  ),
  grouped AS (
    SELECT ts, SUM(delta) AS net_delta
    FROM events_pts
    GROUP BY ts
  ),
  running AS (
    SELECT SUM(net_delta) OVER (ORDER BY ts ASC) AS qty
    FROM grouped
  )
  SELECT COALESCE(MAX(qty), 0) INTO peak_used FROM running;

  IF peak_used > max_qty THEN
    RAISE EXCEPTION 'inventory allocation exceeds available quantity (% > %)', peak_used, max_qty
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;
CREATE TRIGGER event_inventory_allocations_capacity_guard
  BEFORE INSERT OR UPDATE ON event_inventory_allocations
  FOR EACH ROW EXECUTE FUNCTION guard_inventory_allocation_capacity();

CREATE TABLE event_catering_items (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id bigint NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (btrim(title) <> '' AND length(title) <= 200),
  person_count integer NOT NULL CHECK (person_count BETWEEN 1 AND 100000),
  unit_amount_cents bigint NOT NULL CHECK (unit_amount_cents >= 0 AND unit_amount_cents <= 100000000),
  total_amount_cents bigint GENERATED ALWAYS AS (person_count::bigint * unit_amount_cents) STORED,
  item_date date NOT NULL,
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 1000),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_by text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX event_catering_items_event_idx
  ON event_catering_items (event_id, item_date DESC, id DESC);

CREATE TABLE event_organizer_tasks (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id bigint NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (btrim(title) <> '' AND length(title) <= 200),
  assignee_user_id text REFERENCES "user"(id) ON DELETE SET NULL,
  due_date date,
  status text NOT NULL DEFAULT 'todo' CHECK (status IN ('todo','doing','done')),
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 1000),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_by text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX event_organizer_tasks_event_idx
  ON event_organizer_tasks (event_id, status, due_date NULLS LAST, id DESC);

CREATE TABLE event_budget_audit_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id bigint NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  entity_type text NOT NULL CHECK (entity_type IN (
    'category', 'sponsor', 'budget_item', 'inventory_item',
    'inventory_allocation', 'catering', 'task'
  )),
  entity_id bigint NOT NULL,
  action text NOT NULL CHECK (action IN ('created','updated','deleted','returned')),
  actor_user_id text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  before_data jsonb,
  after_data jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX event_budget_audit_history_event_idx
  ON event_budget_audit_history (event_id, created_at DESC, id DESC);

-- 6. Shared immutability trigger for all new append-only history tables.
CREATE FUNCTION prevent_w05_history_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% rows are immutable', TG_TABLE_NAME;
END;
$$;

CREATE TRIGGER event_announcement_history_immutable
  BEFORE UPDATE OR DELETE ON event_announcement_history
  FOR EACH ROW EXECUTE FUNCTION prevent_w05_history_mutation();

CREATE TRIGGER social_moderation_history_immutable
  BEFORE UPDATE OR DELETE ON social_moderation_history
  FOR EACH ROW EXECUTE FUNCTION prevent_w05_history_mutation();

CREATE TRIGGER event_budget_audit_history_immutable
  BEFORE UPDATE OR DELETE ON event_budget_audit_history
  FOR EACH ROW EXECUTE FUNCTION prevent_w05_history_mutation();
