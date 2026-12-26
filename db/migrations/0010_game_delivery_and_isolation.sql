CREATE TABLE event_games (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id bigint NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  team_id bigint,
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  is_demo boolean NOT NULL DEFAULT false,
  draft jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(draft) = 'object'),
  draft_revision integer NOT NULL DEFAULT 0 CHECK (draft_revision >= 0),
  pinned_version_id bigint,
  published_version_id bigint,
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(event_id,id),
  UNIQUE(event_id,team_id),
  FOREIGN KEY(event_id,team_id) REFERENCES event_teams(event_id,id) ON DELETE RESTRICT,
  CHECK ((published_version_id IS NULL) = (published_at IS NULL)),
  CHECK (NOT is_demo OR team_id IS NULL)
);
CREATE INDEX event_games_public_idx ON event_games(event_id,slug) WHERE published_version_id IS NOT NULL;

CREATE TABLE event_game_versions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id bigint NOT NULL,
  game_id bigint NOT NULL,
  version_number integer NOT NULL CHECK (version_number > 0),
  submitted_by text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  submitted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  submission_key text NOT NULL CHECK (length(submission_key) BETWEEN 8 AND 128),
  snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
  UNIQUE(event_id,game_id,id),
  UNIQUE(game_id,version_number),
  UNIQUE(game_id,submission_key),
  FOREIGN KEY(event_id,game_id) REFERENCES event_games(event_id,id) ON DELETE RESTRICT
);
CREATE INDEX event_game_versions_history_idx ON event_game_versions(event_id,game_id,version_number DESC);

CREATE TABLE event_game_files (
  id uuid PRIMARY KEY,
  event_id bigint NOT NULL,
  game_id bigint NOT NULL,
  file_kind text NOT NULL CHECK (file_kind IN ('html5_zip','download_zip','cover','screenshot')),
  original_name text NOT NULL CHECK (btrim(original_name) <> '' AND length(original_name) <= 255),
  storage_relative_path text NOT NULL UNIQUE CHECK (storage_relative_path ~ '^[a-f0-9]{32}(\.[a-z0-9]{1,8})?$'),
  detected_mime_type text NOT NULL,
  byte_size bigint NOT NULL CHECK (byte_size > 0 AND byte_size <= 524288000),
  sha256 text NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  scan_status text NOT NULL CHECK (scan_status IN ('pending','clean','rejected','error')),
  scan_adapter text NOT NULL,
  scan_detail text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(event_id,game_id,id),
  FOREIGN KEY(event_id,game_id) REFERENCES event_games(event_id,id) ON DELETE RESTRICT,
  CHECK ((file_kind IN ('html5_zip','download_zip') AND byte_size <= 209715200)
      OR (file_kind IN ('cover','screenshot') AND byte_size <= 5242880))
);
CREATE INDEX event_game_files_game_kind_idx ON event_game_files(event_id,game_id,file_kind,created_at DESC);

CREATE TABLE event_game_version_files (
  event_id bigint NOT NULL,
  game_id bigint NOT NULL,
  version_id bigint NOT NULL,
  file_id uuid NOT NULL,
  PRIMARY KEY(version_id,file_id),
  FOREIGN KEY(event_id,game_id,version_id) REFERENCES event_game_versions(event_id,game_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(event_id,game_id,file_id) REFERENCES event_game_files(event_id,game_id,id) ON DELETE RESTRICT
);
CREATE INDEX event_game_version_files_file_idx ON event_game_version_files(file_id);

CREATE TABLE event_game_zip_entries (
  file_id uuid NOT NULL REFERENCES event_game_files(id) ON DELETE CASCADE,
  asset_path text NOT NULL CHECK (length(asset_path) BETWEEN 1 AND 512
    AND asset_path !~ '(^/|(^|/)\.\.(/|$)|\\|[[:cntrl:]])'),
  uncompressed_size bigint NOT NULL CHECK (uncompressed_size >= 0 AND uncompressed_size <= 524288000),
  PRIMARY KEY(file_id,asset_path)
);
CREATE UNIQUE INDEX event_game_zip_entries_casefold_unique ON event_game_zip_entries(file_id,lower(asset_path));
ALTER TABLE event_game_zip_entries ALTER COLUMN file_id SET NOT NULL;

ALTER TABLE event_games
  ADD CONSTRAINT event_games_pinned_version_fk
    FOREIGN KEY(event_id,id,pinned_version_id) REFERENCES event_game_versions(event_id,game_id,id) ON DELETE RESTRICT,
  ADD CONSTRAINT event_games_published_version_fk
    FOREIGN KEY(event_id,id,published_version_id) REFERENCES event_game_versions(event_id,game_id,id) ON DELETE RESTRICT;

CREATE TABLE event_game_pin_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id bigint NOT NULL,
  game_id bigint NOT NULL,
  previous_version_id bigint,
  next_version_id bigint,
  actor_user_id text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  reason text NOT NULL CHECK (btrim(reason) <> '' AND length(reason) <= 1000),
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(event_id,game_id) REFERENCES event_games(event_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(event_id,game_id,previous_version_id) REFERENCES event_game_versions(event_id,game_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(event_id,game_id,next_version_id) REFERENCES event_game_versions(event_id,game_id,id) ON DELETE RESTRICT
);
CREATE INDEX event_game_pin_history_idx ON event_game_pin_history(event_id,game_id,changed_at DESC,id DESC);

CREATE TABLE event_game_publication_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id bigint NOT NULL,
  game_id bigint NOT NULL,
  version_id bigint NOT NULL,
  action text NOT NULL CHECK (action IN ('published','unpublished')),
  actor_user_id text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  reason text NOT NULL DEFAULT '' CHECK (length(reason) <= 1000),
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(event_id,game_id,version_id) REFERENCES event_game_versions(event_id,game_id,id) ON DELETE RESTRICT,
  CHECK (action <> 'unpublished' OR btrim(reason) <> '')
);
CREATE INDEX event_game_publication_history_idx ON event_game_publication_history(event_id,game_id,changed_at DESC,id DESC);

ALTER TABLE email_outbox DROP CONSTRAINT email_outbox_message_type_check;
ALTER TABLE email_outbox ADD CONSTRAINT email_outbox_message_type_check CHECK (message_type IN
 ('email_verification','application_received','application_updated','student_status_reviewed',
  'selection_accepted','selection_rejected','selection_waitlisted','waitlist_invited',
  'training_schedule_changed','teams_finalized','team_membership_changed','jam_extended',
  'game_published','game_unpublished'));

CREATE FUNCTION prevent_event_game_version_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('gamejam.remove_demo_games',true) = 'on'
     AND EXISTS(SELECT 1 FROM event_games WHERE id=OLD.game_id AND is_demo) THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'game versions are immutable';
END;
$$;
CREATE TRIGGER event_game_versions_immutable
  BEFORE UPDATE OR DELETE ON event_game_versions
  FOR EACH ROW EXECUTE FUNCTION prevent_event_game_version_mutation();

CREATE FUNCTION guard_event_game_file_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('gamejam.remove_demo_games',true) = 'on'
     AND EXISTS(SELECT 1 FROM event_games WHERE id=OLD.game_id AND is_demo) THEN RETURN OLD; END IF;
  IF TG_OP = 'DELETE' AND EXISTS(SELECT 1 FROM event_game_version_files WHERE file_id=OLD.id) THEN
    RAISE EXCEPTION 'delivered game files are immutable';
  END IF;
  IF TG_OP = 'UPDATE' THEN RAISE EXCEPTION 'game file metadata is immutable'; END IF;
  RETURN OLD;
END;
$$;
CREATE TRIGGER event_game_files_immutable_after_delivery
  BEFORE UPDATE OR DELETE ON event_game_files
  FOR EACH ROW EXECUTE FUNCTION guard_event_game_file_mutation();
CREATE FUNCTION guard_event_games_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.event_id IS DISTINCT FROM OLD.event_id THEN
    RAISE EXCEPTION 'event_games.event_id is immutable';
  END IF;
  IF NEW.is_demo IS DISTINCT FROM OLD.is_demo THEN
    RAISE EXCEPTION 'event_games.is_demo is immutable';
  END IF;
  IF NEW.team_id IS DISTINCT FROM OLD.team_id THEN
    RAISE EXCEPTION 'event_games.team_id is immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER event_games_identity_immutable
  BEFORE UPDATE ON event_games
  FOR EACH ROW EXECUTE FUNCTION guard_event_games_identity();

CREATE FUNCTION prevent_event_game_version_file_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (
      SELECT 1
      FROM event_game_versions v
      WHERE v.event_id = NEW.event_id
        AND v.game_id = NEW.game_id
        AND v.id = NEW.version_id
        AND v.xmin = pg_current_xact_id()::xid
        AND jsonb_typeof(v.snapshot->'files') = 'array'
        AND (v.snapshot->'files') ? NEW.file_id::text
    ) THEN
      RAISE EXCEPTION 'version file sets are immutable';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' AND current_setting('gamejam.remove_demo_games',true) = 'on'
     AND EXISTS(SELECT 1 FROM event_games WHERE id=OLD.game_id AND is_demo) THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'version file sets are immutable';
END;
$$;
CREATE TRIGGER event_game_version_files_immutable
  BEFORE INSERT OR UPDATE OR DELETE ON event_game_version_files
  FOR EACH ROW EXECUTE FUNCTION prevent_event_game_version_file_mutation();

CREATE FUNCTION guard_event_game_zip_entry_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF NOT EXISTS (SELECT 1 FROM event_game_version_files WHERE file_id = OLD.file_id) THEN
      RETURN OLD;
    END IF;
    IF current_setting('gamejam.remove_demo_games', true) = 'on'
       AND EXISTS (
         SELECT 1
         FROM event_game_files f
         JOIN event_games g ON g.id = f.game_id AND g.event_id = f.event_id
         WHERE f.id = OLD.file_id AND g.is_demo
       ) THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'delivered zip entries are immutable';
  END IF;
  IF EXISTS (SELECT 1 FROM event_game_version_files WHERE file_id = NEW.file_id)
     OR (TG_OP = 'UPDATE' AND EXISTS (SELECT 1 FROM event_game_version_files WHERE file_id = OLD.file_id)) THEN
    RAISE EXCEPTION 'delivered zip entries are immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER event_game_zip_entries_immutable
  BEFORE INSERT OR UPDATE OR DELETE ON event_game_zip_entries
  FOR EACH ROW EXECUTE FUNCTION guard_event_game_zip_entry_mutation();

CREATE FUNCTION prevent_event_game_history_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('gamejam.remove_demo_games', true) = 'on'
     AND EXISTS (SELECT 1 FROM event_games WHERE id = OLD.game_id AND is_demo) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'game history is immutable';
END;
$$;
CREATE TRIGGER event_game_pin_history_immutable
  BEFORE UPDATE OR DELETE ON event_game_pin_history
  FOR EACH ROW EXECUTE FUNCTION prevent_event_game_history_mutation();
CREATE TRIGGER event_game_publication_history_immutable
  BEFORE UPDATE OR DELETE ON event_game_publication_history
  FOR EACH ROW EXECUTE FUNCTION prevent_event_game_history_mutation();
