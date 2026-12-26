-- 0012: Jury, results, public voting, and verifiable certificates.
-- Safe whether or not migration 0011 (announcements/social) has been applied.

ALTER TABLE email_outbox DROP CONSTRAINT IF EXISTS email_outbox_message_type_check;
ALTER TABLE email_outbox ADD CONSTRAINT email_outbox_message_type_check CHECK (message_type IN (
  'email_verification','application_received','application_updated','student_status_reviewed',
  'selection_accepted','selection_rejected','selection_waitlisted','waitlist_invited',
  'training_schedule_changed','teams_finalized','team_membership_changed','jam_extended',
  'game_published','game_unpublished',
  'event_announcement','reminder_application_deadline','reminder_participation_deadline',
  'reminder_training_start','reminder_game_submission_deadline','reminder_jury_deadline',
  'results_published'
));

-- ---------------------------------------------------------------------------
-- 1. Jury rubrics, assignments, evaluations, exclusions, and history
-- ---------------------------------------------------------------------------

CREATE TABLE event_jury_rubrics (
  event_id bigint PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
  criteria jsonb NOT NULL CHECK (jsonb_typeof(criteria) = 'array' AND jsonb_array_length(criteria) > 0),
  updated_by text REFERENCES "user"(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE event_jury_assignments (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id bigint NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  jury_user_id text NOT NULL,
  membership_role_code text NOT NULL DEFAULT 'jury' CHECK (membership_role_code = 'jury'),
  scope text NOT NULL CHECK (scope IN ('all', 'selected')),
  game_id bigint,
  active boolean NOT NULL DEFAULT true,
  assigned_by text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  assigned_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  ended_at timestamptz,
  ended_by text REFERENCES "user"(id) ON DELETE SET NULL,
  end_reason text NOT NULL DEFAULT '' CHECK (length(end_reason) <= 1000),
  UNIQUE (event_id, id),
  FOREIGN KEY (event_id, jury_user_id, membership_role_code)
    REFERENCES event_memberships(event_id, user_id, role_code) ON DELETE RESTRICT,
  FOREIGN KEY (event_id, game_id)
    REFERENCES event_games(event_id, id) ON DELETE RESTRICT,
  CHECK ((scope = 'all' AND game_id IS NULL) OR (scope = 'selected' AND game_id IS NOT NULL)),
  CHECK ((active AND ended_at IS NULL) OR (NOT active AND ended_at IS NOT NULL))
);
CREATE UNIQUE INDEX event_jury_assignments_one_active_all
  ON event_jury_assignments(event_id, jury_user_id)
  WHERE active AND scope = 'all';
CREATE UNIQUE INDEX event_jury_assignments_one_active_game
  ON event_jury_assignments(event_id, jury_user_id, game_id)
  WHERE active AND scope = 'selected';
CREATE INDEX event_jury_assignments_event_idx
  ON event_jury_assignments(event_id, active, jury_user_id);

CREATE TABLE event_jury_evaluations (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id bigint NOT NULL,
  game_id bigint NOT NULL,
  pinned_version_id bigint NOT NULL,
  jury_user_id text NOT NULL,
  membership_role_code text NOT NULL DEFAULT 'jury' CHECK (membership_role_code = 'jury'),
  scores jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(scores) = 'object'),
  team_feedback text NOT NULL DEFAULT '' CHECK (length(team_feedback) <= 5000),
  private_note text NOT NULL DEFAULT '' CHECK (length(private_note) <= 5000),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted')),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  submitted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (event_id, game_id, jury_user_id),
  UNIQUE (event_id, id),
  FOREIGN KEY (event_id, game_id, pinned_version_id)
    REFERENCES event_game_versions(event_id, game_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (event_id, jury_user_id, membership_role_code)
    REFERENCES event_memberships(event_id, user_id, role_code) ON DELETE RESTRICT,
  CHECK ((status = 'draft' AND submitted_at IS NULL) OR (status = 'submitted' AND submitted_at IS NOT NULL))
);
CREATE INDEX event_jury_evaluations_event_status_idx
  ON event_jury_evaluations(event_id, status, game_id);

CREATE TABLE event_jury_exclusions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id bigint NOT NULL,
  game_id bigint NOT NULL,
  jury_user_id text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  reason text NOT NULL CHECK (btrim(reason) <> '' AND length(reason) <= 1000),
  actor_user_id text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  revoked_at timestamptz,
  revoked_by text REFERENCES "user"(id) ON DELETE SET NULL,
  FOREIGN KEY (event_id, game_id) REFERENCES event_games(event_id, id) ON DELETE RESTRICT,
  CHECK ((active AND revoked_at IS NULL) OR (NOT active AND revoked_at IS NOT NULL))
);
CREATE UNIQUE INDEX event_jury_exclusions_one_active
  ON event_jury_exclusions(event_id, game_id, jury_user_id)
  WHERE active;

CREATE TABLE event_jury_evaluation_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id bigint NOT NULL,
  evaluation_id bigint NOT NULL,
  action text NOT NULL CHECK (action IN ('draft_saved', 'submitted', 'reopened')),
  before_status text,
  after_status text NOT NULL CHECK (after_status IN ('draft', 'submitted')),
  before_scores jsonb,
  after_scores jsonb NOT NULL CHECK (jsonb_typeof(after_scores) = 'object'),
  before_team_feedback text,
  after_team_feedback text NOT NULL,
  before_private_note text,
  after_private_note text NOT NULL,
  actor_user_id text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  reason text NOT NULL DEFAULT '' CHECK (length(reason) <= 1000),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (event_id, evaluation_id) REFERENCES event_jury_evaluations(event_id, id) ON DELETE RESTRICT,
  CHECK (action <> 'reopened' OR btrim(reason) <> '')
);
CREATE INDEX event_jury_evaluation_history_eval_idx
  ON event_jury_evaluation_history(event_id, evaluation_id, id DESC);

CREATE FUNCTION guard_event_jury_rubric_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM event_jury_evaluations WHERE event_id = OLD.event_id) THEN
    RAISE EXCEPTION 'jury rubric is locked after evaluations start';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER event_jury_rubrics_locked_after_evaluation
  BEFORE UPDATE OR DELETE ON event_jury_rubrics
  FOR EACH ROW EXECUTE FUNCTION guard_event_jury_rubric_mutation();

CREATE FUNCTION guard_event_jury_evaluation_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'jury evaluations cannot be deleted';
  END IF;
  IF NEW.event_id IS DISTINCT FROM OLD.event_id
     OR NEW.game_id IS DISTINCT FROM OLD.game_id
     OR NEW.pinned_version_id IS DISTINCT FROM OLD.pinned_version_id
     OR NEW.jury_user_id IS DISTINCT FROM OLD.jury_user_id THEN
    RAISE EXCEPTION 'jury evaluation identity and pinned version are immutable';
  END IF;
  IF OLD.status = 'submitted' THEN
    IF current_setting('gamejam.reopen_evaluation', true) = 'on'
       AND NEW.status = 'draft'
       AND NEW.submitted_at IS NULL
       AND NEW.scores IS NOT DISTINCT FROM OLD.scores
       AND NEW.team_feedback IS NOT DISTINCT FROM OLD.team_feedback
       AND NEW.private_note IS NOT DISTINCT FROM OLD.private_note THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'submitted jury evaluations are immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER event_jury_evaluations_immutable
  BEFORE UPDATE OR DELETE ON event_jury_evaluations
  FOR EACH ROW EXECUTE FUNCTION guard_event_jury_evaluation_mutation();

CREATE FUNCTION prevent_event_jury_history_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'jury evaluation history is immutable';
END;
$$;
CREATE TRIGGER event_jury_evaluation_history_immutable
  BEFORE UPDATE OR DELETE ON event_jury_evaluation_history
  FOR EACH ROW EXECUTE FUNCTION prevent_event_jury_history_mutation();

CREATE FUNCTION guard_event_jury_exclusion_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'jury exclusions cannot be deleted';
  END IF;
  IF NEW.event_id IS DISTINCT FROM OLD.event_id
     OR NEW.game_id IS DISTINCT FROM OLD.game_id
     OR NEW.jury_user_id IS DISTINCT FROM OLD.jury_user_id
     OR NEW.reason IS DISTINCT FROM OLD.reason
     OR NEW.actor_user_id IS DISTINCT FROM OLD.actor_user_id THEN
    RAISE EXCEPTION 'jury exclusion record is immutable';
  END IF;
  IF NOT OLD.active AND NEW.active THEN
    RAISE EXCEPTION 'revoked jury exclusion cannot be reactivated';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER event_jury_exclusions_immutable
  BEFORE UPDATE OR DELETE ON event_jury_exclusions
  FOR EACH ROW EXECUTE FUNCTION guard_event_jury_exclusion_mutation();

CREATE FUNCTION guard_event_games_pin_after_evaluation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.pinned_version_id IS DISTINCT FROM OLD.pinned_version_id
     AND EXISTS (
       SELECT 1 FROM event_jury_evaluations
       WHERE event_id = OLD.event_id AND game_id = OLD.id
     ) THEN
    RAISE EXCEPTION 'pinned version cannot change after evaluation begins';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER event_games_pin_locked_after_evaluation
  BEFORE UPDATE ON event_games
  FOR EACH ROW EXECUTE FUNCTION guard_event_games_pin_after_evaluation();

-- ---------------------------------------------------------------------------
-- 2. Results and awards
-- ---------------------------------------------------------------------------

CREATE TABLE event_award_definitions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id bigint NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('rank', 'peoples_choice', 'special')),
  label text NOT NULL CHECK (btrim(label) <> '' AND length(label) <= 160),
  rank_position integer CHECK (rank_position IS NULL OR rank_position BETWEEN 1 AND 10),
  game_id bigint,
  reason text NOT NULL DEFAULT '' CHECK (length(reason) <= 1000),
  created_by text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (event_id, game_id) REFERENCES event_games(event_id, id) ON DELETE RESTRICT,
  CHECK (kind <> 'rank' OR (rank_position IS NOT NULL AND game_id IS NULL)),
  CHECK (kind <> 'peoples_choice' OR (rank_position IS NULL AND game_id IS NULL)),
  CHECK (kind <> 'special' OR (rank_position IS NULL AND game_id IS NOT NULL AND btrim(reason) <> ''))
);
CREATE INDEX event_award_definitions_event_idx ON event_award_definitions(event_id, kind, rank_position, id);

CREATE TABLE event_result_snapshots (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id bigint NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  snapshot_number integer NOT NULL CHECK (snapshot_number > 0),
  status text NOT NULL CHECK (status IN ('finalized', 'revoked', 'published', 'superseded')),
  results jsonb NOT NULL CHECK (jsonb_typeof(results) = 'array'),
  awards jsonb NOT NULL CHECK (jsonb_typeof(awards) = 'array'),
  peoples_choice_summary jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(peoples_choice_summary) = 'array'),
  rubric_snapshot jsonb NOT NULL CHECK (jsonb_typeof(rubric_snapshot) = 'array'),
  finalized_by text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  finalized_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  publish_at timestamptz,
  published_by text REFERENCES "user"(id) ON DELETE SET NULL,
  published_at timestamptz,
  revoked_by text REFERENCES "user"(id) ON DELETE SET NULL,
  revoked_at timestamptz,
  revoke_reason text NOT NULL DEFAULT '' CHECK (length(revoke_reason) <= 1000),
  supersedes_id bigint,
  correction_reason text NOT NULL DEFAULT '' CHECK (length(correction_reason) <= 1000),
  UNIQUE (event_id, id),
  UNIQUE (event_id, snapshot_number),
  FOREIGN KEY (event_id, supersedes_id) REFERENCES event_result_snapshots(event_id, id) ON DELETE RESTRICT,
  CHECK (status <> 'revoked' OR (btrim(revoke_reason) <> '' AND revoked_at IS NOT NULL)),
  CHECK (status <> 'published' OR (published_at IS NOT NULL AND publish_at IS NOT NULL)),
  CHECK (supersedes_id IS NULL OR btrim(correction_reason) <> '')
);
CREATE UNIQUE INDEX event_result_snapshots_one_active
  ON event_result_snapshots(event_id)
  WHERE status = 'finalized';
CREATE INDEX event_result_snapshots_event_idx
  ON event_result_snapshots(event_id, snapshot_number DESC);

CREATE FUNCTION guard_event_result_snapshot_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'result snapshots cannot be deleted';
  END IF;

  PERFORM id FROM events WHERE id = NEW.event_id FOR UPDATE;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status = 'finalized'
       AND EXISTS (
         SELECT 1 FROM event_result_snapshots
         WHERE event_id = NEW.event_id AND status = 'published'
       ) THEN
      IF NEW.supersedes_id IS NULL
         OR NOT EXISTS (
           SELECT 1 FROM event_result_snapshots
           WHERE event_id = NEW.event_id
             AND id = NEW.supersedes_id
             AND status = 'published'
         ) THEN
        RAISE EXCEPTION 'new finalized snapshot must supersede an existing published result';
      END IF;
    END IF;
    IF NEW.status = 'published' THEN
      IF NEW.publish_at IS NOT NULL AND NEW.publish_at <= clock_timestamp() THEN
        IF EXISTS (
          SELECT 1 FROM event_result_snapshots
          WHERE event_id = NEW.event_id
            AND status = 'published'
            AND publish_at IS NOT NULL
            AND publish_at <= clock_timestamp()
        ) THEN
          RAISE EXCEPTION 'only one visible published result snapshot allowed';
        END IF;
      ELSE
        IF EXISTS (
          SELECT 1 FROM event_result_snapshots
          WHERE event_id = NEW.event_id
            AND status = 'published'
            AND publish_at IS NOT NULL
            AND publish_at > clock_timestamp()
        ) THEN
          RAISE EXCEPTION 'only one scheduled published result snapshot allowed';
        END IF;
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.event_id IS DISTINCT FROM OLD.event_id
     OR NEW.snapshot_number IS DISTINCT FROM OLD.snapshot_number
     OR NEW.results IS DISTINCT FROM OLD.results
     OR NEW.awards IS DISTINCT FROM OLD.awards
     OR NEW.peoples_choice_summary IS DISTINCT FROM OLD.peoples_choice_summary
     OR NEW.rubric_snapshot IS DISTINCT FROM OLD.rubric_snapshot
     OR NEW.finalized_by IS DISTINCT FROM OLD.finalized_by
     OR NEW.finalized_at IS DISTINCT FROM OLD.finalized_at
     OR NEW.supersedes_id IS DISTINCT FROM OLD.supersedes_id
     OR NEW.correction_reason IS DISTINCT FROM OLD.correction_reason THEN
    RAISE EXCEPTION 'result snapshot payload is immutable';
  END IF;
  IF OLD.status IN ('revoked', 'superseded') THEN
    RAISE EXCEPTION 'terminal result snapshot cannot change status';
  END IF;
  IF OLD.status = 'finalized' AND NEW.status = 'revoked' THEN
    RETURN NEW;
  END IF;
  IF OLD.status = 'finalized' AND NEW.status = 'published' THEN
    IF NEW.publish_at IS NOT NULL AND NEW.publish_at <= clock_timestamp() THEN
      IF EXISTS (
        SELECT 1 FROM event_result_snapshots
        WHERE event_id = NEW.event_id
          AND id <> OLD.id
          AND status = 'published'
          AND publish_at IS NOT NULL
          AND publish_at <= clock_timestamp()
      ) THEN
        RAISE EXCEPTION 'only one visible published result snapshot allowed';
      END IF;
    ELSE
      IF EXISTS (
        SELECT 1 FROM event_result_snapshots
        WHERE event_id = NEW.event_id
          AND id <> OLD.id
          AND status = 'published'
          AND publish_at IS NOT NULL
          AND publish_at > clock_timestamp()
      ) THEN
        RAISE EXCEPTION 'only one scheduled published result snapshot allowed';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'published' THEN
    IF OLD.publish_at IS NOT NULL
       AND OLD.publish_at <= clock_timestamp()
       AND NEW.publish_at IS DISTINCT FROM OLD.publish_at THEN
      RAISE EXCEPTION 'visible published result snapshot publish_at is immutable';
    END IF;
    IF NEW.status = 'revoked' AND OLD.publish_at IS NOT NULL AND OLD.publish_at > clock_timestamp() THEN
      RETURN NEW;
    END IF;
    IF NEW.status = 'superseded' THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'visible published result snapshot can only be superseded';
  END IF;
  RAISE EXCEPTION 'invalid result snapshot transition';
END;
$$;
CREATE TRIGGER event_result_snapshots_immutable
  BEFORE INSERT OR UPDATE OR DELETE ON event_result_snapshots
  FOR EACH ROW EXECUTE FUNCTION guard_event_result_snapshot_mutation();

-- ---------------------------------------------------------------------------
-- 3. Public voting and privacy-preserving rate limits
-- ---------------------------------------------------------------------------

CREATE TABLE event_voting_settings (
  event_id bigint PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
  starts_at timestamptz,
  ends_at timestamptz,
  updated_by text REFERENCES "user"(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (starts_at IS NULL OR ends_at IS NULL OR ends_at > starts_at)
);

CREATE TABLE event_public_votes (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id bigint NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  voter_user_id text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  game_id bigint NOT NULL,
  status text NOT NULL DEFAULT 'valid' CHECK (status IN ('valid', 'invalidated')),
  invalidated_reason text NOT NULL DEFAULT '' CHECK (length(invalidated_reason) <= 1000),
  invalidated_by text REFERENCES "user"(id) ON DELETE SET NULL,
  invalidated_at timestamptz,
  ip_hmac text CHECK (ip_hmac IS NULL OR ip_hmac ~ '^[a-f0-9]{64}$'),
  ip_hmac_expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (event_id, id),
  FOREIGN KEY (event_id, game_id) REFERENCES event_games(event_id, id) ON DELETE RESTRICT,
  CHECK (status <> 'invalidated' OR (btrim(invalidated_reason) <> '' AND invalidated_at IS NOT NULL))
);
CREATE UNIQUE INDEX event_public_votes_one_active_per_user
  ON event_public_votes(event_id, voter_user_id)
  WHERE status = 'valid';
CREATE INDEX event_public_votes_event_game_idx
  ON event_public_votes(event_id, game_id, status);

CREATE TABLE event_public_vote_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id bigint NOT NULL,
  vote_id bigint NOT NULL,
  action text NOT NULL CHECK (action IN ('cast', 'moved', 'invalidated', 'reinstated')),
  from_game_id bigint,
  to_game_id bigint,
  actor_user_id text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  reason text NOT NULL DEFAULT '' CHECK (length(reason) <= 1000),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (event_id, vote_id) REFERENCES event_public_votes(event_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (event_id, from_game_id) REFERENCES event_games(event_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (event_id, to_game_id) REFERENCES event_games(event_id, id) ON DELETE RESTRICT,
  CHECK (action NOT IN ('invalidated', 'reinstated') OR btrim(reason) <> '')
);
CREATE INDEX event_public_vote_history_vote_idx
  ON event_public_vote_history(event_id, vote_id, id DESC);

CREATE FUNCTION guard_event_public_vote_insert() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  latest_action text;
BEGIN
  SELECT h.action INTO latest_action
  FROM event_public_vote_history h
  JOIN event_public_votes pv ON pv.event_id = h.event_id AND pv.id = h.vote_id
  WHERE h.event_id = NEW.event_id
    AND pv.voter_user_id = NEW.voter_user_id
    AND h.action IN ('invalidated', 'reinstated')
  ORDER BY h.id DESC
  LIMIT 1;

  IF latest_action = 'invalidated' THEN
    RAISE EXCEPTION 'voter voting right is closed due to invalidated vote';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER event_public_votes_guard_insert
  BEFORE INSERT ON event_public_votes
  FOR EACH ROW EXECUTE FUNCTION guard_event_public_vote_insert();

CREATE FUNCTION guard_event_public_vote_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'public votes cannot be deleted';
  END IF;
  IF NEW.event_id IS DISTINCT FROM OLD.event_id
     OR NEW.voter_user_id IS DISTINCT FROM OLD.voter_user_id THEN
    RAISE EXCEPTION 'public vote identity is immutable';
  END IF;
  IF OLD.status = 'invalidated' THEN
    RAISE EXCEPTION 'invalidated public vote is immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER event_public_votes_immutable
  BEFORE UPDATE OR DELETE ON event_public_votes
  FOR EACH ROW EXECUTE FUNCTION guard_event_public_vote_mutation();

CREATE FUNCTION prevent_event_public_vote_history_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'public vote history is immutable';
END;
$$;
CREATE TRIGGER event_public_vote_history_immutable
  BEFORE UPDATE OR DELETE ON event_public_vote_history
  FOR EACH ROW EXECUTE FUNCTION prevent_event_public_vote_history_mutation();

CREATE TABLE public_action_rate_limits (
  scope text NOT NULL CHECK (scope IN ('vote_user', 'vote_ip', 'cert_verify_ip')),
  key_hash text NOT NULL CHECK (key_hash ~ '^[a-f0-9]{64}$'),
  window_started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  attempt_count integer NOT NULL DEFAULT 1 CHECK (attempt_count > 0),
  PRIMARY KEY (scope, key_hash)
);
CREATE INDEX public_action_rate_limits_expires_idx ON public_action_rate_limits(expires_at);

-- ---------------------------------------------------------------------------
-- 4. Certificates and verification history
-- ---------------------------------------------------------------------------

CREATE TABLE event_certificate_templates (
  event_id bigint PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
  title text NOT NULL DEFAULT 'Katılım ve Başarı Belgesi' CHECK (btrim(title) <> '' AND length(title) <= 160),
  body_template text NOT NULL DEFAULT 'Sayın {{ad}}, {{etkinlik}} etkinliğinde {{tur}} olarak yer aldığınız için teşekkür ederiz.' CHECK (btrim(body_template) <> '' AND length(body_template) <= 1500),
  signer_name text NOT NULL DEFAULT 'Organizasyon Ekibi' CHECK (btrim(signer_name) <> '' AND length(signer_name) <= 160),
  signer_title text NOT NULL DEFAULT 'Etkinlik Koordinatörü' CHECK (length(signer_title) <= 160),
  accent_color text NOT NULL DEFAULT '#b83817' CHECK (accent_color ~ '^#[0-9a-fA-F]{6}$'),
  updated_by text REFERENCES "user"(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE event_certificates (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id bigint NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  certificate_number text NOT NULL UNIQUE CHECK (certificate_number ~ '^GJ-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$'),
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  certificate_type text NOT NULL CHECK (certificate_type IN ('participant', 'instructor', 'assistant', 'jury', 'award')),
  award_key text NOT NULL DEFAULT '',
  result_snapshot_id bigint,
  recipient_name text NOT NULL CHECK (btrim(recipient_name) <> '' AND length(recipient_name) <= 200),
  event_name text NOT NULL CHECK (btrim(event_name) <> '' AND length(event_name) <= 200),
  event_year integer NOT NULL,
  award_label text NOT NULL DEFAULT '' CHECK (length(award_label) <= 200),
  game_title text NOT NULL DEFAULT '' CHECK (length(game_title) <= 200),
  template_snapshot jsonb NOT NULL CHECK (jsonb_typeof(template_snapshot) = 'object'),
  issued_by text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  issued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  status text NOT NULL DEFAULT 'valid' CHECK (status IN ('valid', 'revoked')),
  revoked_by text REFERENCES "user"(id) ON DELETE SET NULL,
  revoked_at timestamptz,
  revoke_reason text NOT NULL DEFAULT '' CHECK (length(revoke_reason) <= 1000),
  UNIQUE (event_id, id),
  FOREIGN KEY (event_id, result_snapshot_id) REFERENCES event_result_snapshots(event_id, id) ON DELETE RESTRICT,
  CHECK (certificate_type <> 'award' OR (result_snapshot_id IS NOT NULL AND btrim(award_label) <> '' AND btrim(award_key) <> '')),
  CHECK (certificate_type = 'award' OR award_key = ''),
  CHECK ((status = 'valid' AND revoked_at IS NULL) OR (status = 'revoked' AND revoked_at IS NOT NULL AND btrim(revoke_reason) <> ''))
);
CREATE UNIQUE INDEX event_certificates_one_valid
  ON event_certificates(event_id, user_id, certificate_type, award_key)
  WHERE status = 'valid';
CREATE INDEX event_certificates_event_user_idx ON event_certificates(event_id, user_id, status);

CREATE TABLE event_certificate_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id bigint NOT NULL,
  certificate_id bigint NOT NULL,
  action text NOT NULL CHECK (action IN ('issued', 'revoked')),
  actor_user_id text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  reason text NOT NULL DEFAULT '' CHECK (length(reason) <= 1000),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (event_id, certificate_id) REFERENCES event_certificates(event_id, id) ON DELETE RESTRICT,
  CHECK (action <> 'revoked' OR btrim(reason) <> '')
);
CREATE INDEX event_certificate_history_cert_idx ON event_certificate_history(event_id, certificate_id, id DESC);

CREATE FUNCTION guard_event_certificate_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'certificates cannot be deleted';
  END IF;
  IF NEW.event_id IS DISTINCT FROM OLD.event_id
     OR NEW.certificate_number IS DISTINCT FROM OLD.certificate_number
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.certificate_type IS DISTINCT FROM OLD.certificate_type
     OR NEW.award_key IS DISTINCT FROM OLD.award_key
     OR NEW.result_snapshot_id IS DISTINCT FROM OLD.result_snapshot_id
     OR NEW.recipient_name IS DISTINCT FROM OLD.recipient_name
     OR NEW.event_name IS DISTINCT FROM OLD.event_name
     OR NEW.event_year IS DISTINCT FROM OLD.event_year
     OR NEW.award_label IS DISTINCT FROM OLD.award_label
     OR NEW.game_title IS DISTINCT FROM OLD.game_title
     OR NEW.template_snapshot IS DISTINCT FROM OLD.template_snapshot
     OR NEW.issued_by IS DISTINCT FROM OLD.issued_by
     OR NEW.issued_at IS DISTINCT FROM OLD.issued_at THEN
    RAISE EXCEPTION 'certificate content is immutable';
  END IF;
  IF OLD.status = 'revoked' THEN
    RAISE EXCEPTION 'revoked certificate is immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER event_certificates_immutable
  BEFORE UPDATE OR DELETE ON event_certificates
  FOR EACH ROW EXECUTE FUNCTION guard_event_certificate_mutation();

CREATE FUNCTION prevent_event_certificate_history_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'certificate history is immutable';
END;
$$;
CREATE TRIGGER event_certificate_history_immutable
  BEFORE UPDATE OR DELETE ON event_certificate_history
  FOR EACH ROW EXECUTE FUNCTION prevent_event_certificate_history_mutation();
