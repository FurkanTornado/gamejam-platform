CREATE TABLE training_sessions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id bigint NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (btrim(title) <> ''),
  description text NOT NULL DEFAULT '',
  starts_at timestamptz NOT NULL,
  location text NOT NULL CHECK (btrim(location) <> ''),
  planned_minutes integer NOT NULL CHECK (planned_minutes BETWEEN 1 AND 1440),
  status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'cancelled')),
  created_by text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (event_id, id)
);
CREATE INDEX training_sessions_event_time_idx ON training_sessions(event_id, starts_at, id);

CREATE TABLE training_staff (
  event_id bigint NOT NULL,
  training_id bigint NOT NULL,
  user_id text NOT NULL,
  role_code text NOT NULL CHECK (role_code IN ('instructor', 'assistant')),
  PRIMARY KEY (training_id, user_id, role_code),
  FOREIGN KEY (event_id, training_id) REFERENCES training_sessions(event_id, id) ON DELETE CASCADE,
  FOREIGN KEY (event_id, user_id, role_code) REFERENCES event_memberships(event_id, user_id, role_code) ON DELETE RESTRICT
);
CREATE INDEX training_staff_user_idx ON training_staff(event_id, user_id, training_id);

CREATE TABLE training_attendance (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id bigint NOT NULL,
  training_id bigint NOT NULL,
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  membership_id bigint NOT NULL REFERENCES event_memberships(id) ON DELETE RESTRICT,
  status text NOT NULL CHECK (status IN ('present', 'late', 'absent', 'excused')),
  reason text NOT NULL DEFAULT '',
  recorded_by text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (training_id, user_id),
  FOREIGN KEY (event_id, training_id) REFERENCES training_sessions(event_id, id) ON DELETE CASCADE,
  CHECK (status <> 'excused' OR btrim(reason) <> '')
);
CREATE INDEX training_attendance_user_idx ON training_attendance(event_id, user_id, training_id);

CREATE TABLE training_attendance_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  attendance_id bigint NOT NULL REFERENCES training_attendance(id) ON DELETE CASCADE,
  before_status text NOT NULL CHECK (before_status IN ('present', 'late', 'absent', 'excused')),
  after_status text NOT NULL CHECK (after_status IN ('present', 'late', 'absent', 'excused')),
  before_reason text NOT NULL,
  after_reason text NOT NULL,
  actor_user_id text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  change_reason text NOT NULL CHECK (btrim(change_reason) <> ''),
  changed_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE training_qr_codes (
  training_id bigint PRIMARY KEY REFERENCES training_sessions(id) ON DELETE CASCADE,
  code_hash text NOT NULL UNIQUE CHECK (code_hash ~ '^[a-f0-9]{64}$'),
  expires_at timestamptz NOT NULL,
  issued_by text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE event_training_settings (
  event_id bigint PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
  attendance_threshold numeric(5,2) NOT NULL DEFAULT 75 CHECK (attendance_threshold BETWEEN 0 AND 100)
);

CREATE TABLE training_materials (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id bigint NOT NULL,
  training_id bigint NOT NULL,
  kind text NOT NULL CHECK (kind IN ('note', 'link', 'pdf')),
  title text NOT NULL CHECK (btrim(title) <> ''),
  body_text text NOT NULL DEFAULT '',
  url text,
  storage_relative_path text,
  scan_status text CHECK (scan_status IN ('clean', 'rejected', 'error')),
  sha256 text CHECK (sha256 IS NULL OR sha256 ~ '^[a-f0-9]{64}$'),
  created_by text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (event_id, training_id) REFERENCES training_sessions(event_id, id) ON DELETE CASCADE,
  CHECK ((kind = 'note' AND body_text <> '' AND url IS NULL AND storage_relative_path IS NULL)
      OR (kind = 'link' AND url IS NOT NULL AND storage_relative_path IS NULL)
      OR (kind = 'pdf' AND url IS NULL AND storage_relative_path IS NOT NULL AND scan_status IS NOT NULL))
);

CREATE TABLE training_questions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id bigint NOT NULL,
  training_id bigint NOT NULL,
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  question text NOT NULL CHECK (btrim(question) <> ''),
  answer text NOT NULL DEFAULT '',
  answered_by text REFERENCES "user"(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (event_id, training_id) REFERENCES training_sessions(event_id, id) ON DELETE CASCADE
);
CREATE INDEX training_questions_event_idx ON training_questions(event_id, training_id, created_at);

CREATE TABLE training_reviews (
  event_id bigint NOT NULL,
  training_id bigint NOT NULL,
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  rating integer NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment text NOT NULL DEFAULT '' CHECK (length(comment) <= 3000),
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (training_id, user_id),
  FOREIGN KEY (event_id, training_id) REFERENCES training_sessions(event_id, id) ON DELETE CASCADE
);

CREATE TABLE training_rates (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id bigint NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  user_id text REFERENCES "user"(id) ON DELETE CASCADE,
  training_id bigint REFERENCES training_sessions(id) ON DELETE CASCADE,
  role_code text CHECK (role_code IN ('instructor', 'assistant')),
  hourly_rate_cents integer NOT NULL CHECK (hourly_rate_cents BETWEEN 0 AND 100000000),
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (user_id IS NOT NULL OR role_code IS NOT NULL),
  UNIQUE NULLS NOT DISTINCT (event_id, user_id, training_id, role_code)
);

CREATE TABLE instructor_payouts (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id bigint NOT NULL,
  training_id bigint NOT NULL,
  staff_user_id text NOT NULL,
  role_code text NOT NULL CHECK (role_code IN ('instructor', 'assistant')),
  planned_minutes integer NOT NULL CHECK (planned_minutes BETWEEN 1 AND 1440),
  actual_minutes integer CHECK (actual_minutes BETWEEN 1 AND 1440),
  hourly_rate_cents integer CHECK (hourly_rate_cents BETWEEN 0 AND 100000000),
  amount_cents bigint CHECK (amount_cents >= 0),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'paid')),
  explanation text NOT NULL DEFAULT '',
  approved_by text REFERENCES "user"(id) ON DELETE SET NULL,
  approved_at timestamptz,
  paid_by text REFERENCES "user"(id) ON DELETE SET NULL,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (event_id, training_id) REFERENCES training_sessions(event_id, id) ON DELETE CASCADE,
  FOREIGN KEY (training_id, staff_user_id, role_code) REFERENCES training_staff(training_id, user_id, role_code) ON DELETE CASCADE,
  UNIQUE (training_id, staff_user_id, role_code),
  CHECK ((status = 'pending' AND approved_at IS NULL AND paid_at IS NULL)
      OR (status = 'approved' AND approved_at IS NOT NULL AND paid_at IS NULL)
      OR (status = 'paid' AND approved_at IS NOT NULL AND paid_at IS NOT NULL))
);
CREATE INDEX instructor_payouts_owner_idx ON instructor_payouts(event_id, staff_user_id, status);

CREATE TABLE instructor_payout_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  payout_id bigint NOT NULL REFERENCES instructor_payouts(id) ON DELETE CASCADE,
  before_minutes integer NOT NULL,
  after_minutes integer NOT NULL,
  before_amount_cents bigint NOT NULL,
  after_amount_cents bigint NOT NULL,
  actor_user_id text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  change_reason text NOT NULL CHECK (btrim(change_reason) <> ''),
  changed_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE email_outbox DROP CONSTRAINT email_outbox_message_type_check;
ALTER TABLE email_outbox ADD CONSTRAINT email_outbox_message_type_check CHECK (message_type IN
 ('email_verification','application_received','application_updated','student_status_reviewed',
  'selection_accepted','selection_rejected','selection_waitlisted','waitlist_invited','training_schedule_changed'));
ALTER TABLE email_outbox DROP CONSTRAINT email_outbox_mailbox_channel_check;
ALTER TABLE email_outbox ADD CONSTRAINT email_outbox_mailbox_channel_check CHECK (
  (mailbox_channel = 'baun_outlook' AND recipient_email ~ '^[^@\s]+@ogr\.balikesir\.edu\.tr$')
  OR (mailbox_channel = 'baun_student_mail' AND recipient_email ~ '^[^@\s]+@baun\.edu\.tr$')
  OR (mailbox_channel = 'event_notification' AND recipient_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')
);
ALTER TABLE synthetic_local_mailbox_messages DROP CONSTRAINT synthetic_local_mailbox_channel_check;
ALTER TABLE synthetic_local_mailbox_messages ADD CONSTRAINT synthetic_local_mailbox_channel_check
  CHECK (mailbox_channel IN ('baun_outlook','baun_student_mail','event_notification'));
