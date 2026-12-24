CREATE TABLE event_selection_settings (
  event_id bigint PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
  criteria jsonb NOT NULL DEFAULT '[{"key":"general","label":"Genel","weight":1}]',
  class_priority numeric NOT NULL DEFAULT 0 CHECK (class_priority BETWEEN 0 AND 100),
  rejection_priority numeric NOT NULL DEFAULT 0 CHECK (rejection_priority BETWEEN 0 AND 100),
  response_deadline timestamptz,
  CHECK (jsonb_typeof(criteria) = 'array' AND jsonb_array_length(criteria) > 0)
);
CREATE TABLE application_evaluations (
  application_id bigint NOT NULL REFERENCES event_applications(id) ON DELETE CASCADE,
  reviewer_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  scores jsonb NOT NULL CHECK (jsonb_typeof(scores) = 'object'),
  private_note text NOT NULL DEFAULT '' CHECK (length(private_note) <= 2000),
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (application_id, reviewer_id)
);
CREATE TABLE participation_invitations (
  id uuid PRIMARY KEY,
  application_id bigint NOT NULL,
  event_id bigint NOT NULL,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  expires_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','declined','expired')),
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  resolved_at timestamptz,
  FOREIGN KEY (application_id,event_id) REFERENCES event_applications(id,event_id) ON DELETE CASCADE,
  CHECK ((status = 'pending' AND resolved_at IS NULL) OR (status <> 'pending' AND resolved_at IS NOT NULL))
);
CREATE UNIQUE INDEX participation_one_pending_or_confirmed ON participation_invitations(application_id)
  WHERE status IN ('pending','confirmed');
CREATE TABLE selection_decisions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  application_id bigint NOT NULL REFERENCES event_applications(id) ON DELETE CASCADE,
  actor_id text REFERENCES "user"(id) ON DELETE SET NULL,
  decision text NOT NULL CHECK (decision IN ('under_review','accepted','waitlisted','rejected','withdrawn')),
  manual_reason text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE email_outbox DROP CONSTRAINT email_outbox_message_type_check;
ALTER TABLE email_outbox ADD CONSTRAINT email_outbox_message_type_check CHECK (message_type IN
 ('email_verification','application_received','application_updated','student_status_reviewed',
  'selection_accepted','selection_rejected','selection_waitlisted','waitlist_invited'));
CREATE TABLE github_review_checks (
 application_id bigint PRIMARY KEY REFERENCES event_applications(id) ON DELETE CASCADE,
 status text NOT NULL CHECK (status IN ('ok','timeout','error','disabled')),
 checked_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
