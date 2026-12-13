CREATE TABLE event_application_configs (
  event_id bigint PRIMARY KEY REFERENCES events (id) ON DELETE CASCADE,
  faculties_departments jsonb NOT NULL DEFAULT '[
    {
      "faculty": "Mühendislik Fakültesi",
      "departments": ["Bilgisayar Mühendisliği", "Elektrik-Elektronik Mühendisliği", "Endüstri Mühendisliği", "Makine Mühendisliği"]
    },
    {
      "faculty": "Güzel Sanatlar Fakültesi",
      "departments": ["Grafik Sanatlar", "Resim", "Heykel"]
    },
    {
      "faculty": "Fen-Edebiyat Fakültesi",
      "departments": ["Matematik", "Fizik", "Türk Dili ve Edebiyatı"]
    },
    {
      "faculty": "Balıkesir Meslek Yüksekokulu",
      "departments": ["Bilgisayar Programcılığı", "Grafik Tasarımı"]
    }
  ]'::jsonb,
  field_config jsonb NOT NULL DEFAULT '{
    "githubUrl": { "enabled": true, "required": false },
    "portfolioUrl": { "enabled": true, "required": false },
    "experienceSummary": { "enabled": true, "required": false },
    "toolsUsed": { "enabled": true, "required": false },
    "motivation": { "enabled": true, "required": false },
    "customFields": []
  }'::jsonb,
  updated_by text REFERENCES "user" ("id") ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT event_application_configs_faculties_array_check
    CHECK (jsonb_typeof(faculties_departments) = 'array'),
  CONSTRAINT event_application_configs_field_config_object_check
    CHECK ((
      jsonb_typeof(field_config) = 'object'
      AND field_config ?& ARRAY[
        'githubUrl', 'portfolioUrl', 'experienceSummary', 'toolsUsed', 'motivation', 'customFields'
      ]
      AND jsonb_typeof(field_config->'customFields') = 'array'
    ) IS TRUE)
);

CREATE TABLE event_applications (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id bigint NOT NULL REFERENCES events (id) ON DELETE CASCADE,
  applicant_user_id text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  full_name text NOT NULL,
  student_number text NOT NULL,
  phone text NOT NULL,
  university_email text NOT NULL,
  email_mailbox_channel text NOT NULL,
  faculty text NOT NULL,
  department text NOT NULL,
  class_year integer NOT NULL,
  gpa numeric(3, 2) NOT NULL,
  category text NOT NULL,
  github_url text NOT NULL DEFAULT '',
  portfolio_url text NOT NULL DEFAULT '',
  experience_summary text NOT NULL DEFAULT '',
  tools_used text NOT NULL DEFAULT '',
  motivation text NOT NULL DEFAULT '',
  custom_answers jsonb NOT NULL DEFAULT '{}'::jsonb,
  application_status text NOT NULL DEFAULT 'submitted',
  email_verification_status text NOT NULL DEFAULT 'pending',
  verified_email_address text,
  email_verified_at timestamptz,
  student_status_verification text NOT NULL DEFAULT 'unverified',
  student_status_reviewed_by text REFERENCES "user" ("id") ON DELETE SET NULL,
  student_status_reviewed_at timestamptz,
  student_status_review_note text NOT NULL DEFAULT '',
  result_summary text NOT NULL DEFAULT '',
  submitted_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT event_applications_full_name_nonempty_check
    CHECK (btrim(full_name) <> ''),
  CONSTRAINT event_applications_student_number_format_check
    CHECK (student_number ~ '^[A-Za-z0-9_-]{4,32}$'),
  CONSTRAINT event_applications_phone_nonempty_check
    CHECK (btrim(phone) <> ''),
  CONSTRAINT event_applications_university_email_lowercase_check
    CHECK (university_email = lower(btrim(university_email))),
  CONSTRAINT event_applications_mailbox_channel_check
    CHECK (
      (email_mailbox_channel = 'baun_outlook' AND university_email ~ '^[^@\s]+@ogr\.balikesir\.edu\.tr$')
      OR (email_mailbox_channel = 'baun_student_mail' AND university_email ~ '^[^@\s]+@baun\.edu\.tr$')
    ),
  CONSTRAINT event_applications_faculty_nonempty_check
    CHECK (btrim(faculty) <> ''),
  CONSTRAINT event_applications_department_nonempty_check
    CHECK (btrim(department) <> ''),
  CONSTRAINT event_applications_class_year_range_check
    CHECK (class_year BETWEEN 0 AND 6),
  CONSTRAINT event_applications_gpa_range_check
    CHECK (gpa >= 0.00 AND gpa <= 4.00),
  CONSTRAINT event_applications_category_nonempty_check
    CHECK (btrim(category) <> ''),
  CONSTRAINT event_applications_custom_answers_object_check
    CHECK (jsonb_typeof(custom_answers) = 'object'),
  CONSTRAINT event_applications_status_check
    CHECK (application_status IN (
      'draft',
      'submitted',
      'under_review',
      'accepted',
      'waitlisted',
      'rejected',
      'withdrawn'
    )),
  CONSTRAINT event_applications_email_verification_status_check
    CHECK (email_verification_status IN ('unverified', 'pending', 'verified')),
  CONSTRAINT event_applications_email_verification_consistency_check
    CHECK (
      (email_verification_status = 'verified' AND verified_email_address = university_email AND email_verified_at IS NOT NULL)
      OR (email_verification_status <> 'verified' AND verified_email_address IS NULL AND email_verified_at IS NULL)
    ),
  CONSTRAINT event_applications_student_status_check
    CHECK (student_status_verification IN ('unverified', 'pending_review', 'verified', 'rejected')),
  CONSTRAINT event_applications_student_status_review_consistency_check
    CHECK (
      (student_status_verification IN ('verified', 'rejected') AND student_status_reviewed_at IS NOT NULL)
      OR (student_status_verification IN ('unverified', 'pending_review') AND student_status_reviewed_at IS NULL)
    ),
  CONSTRAINT event_applications_id_event_unique
    UNIQUE (id, event_id),
  CONSTRAINT event_applications_event_user_unique
    UNIQUE (event_id, applicant_user_id),
  CONSTRAINT event_applications_event_student_number_unique
    UNIQUE (event_id, student_number),
  CONSTRAINT event_applications_event_email_unique
    UNIQUE (event_id, university_email)
);

CREATE INDEX event_applications_event_status_idx
  ON event_applications (event_id, application_status, created_at DESC);

CREATE INDEX event_applications_event_student_verification_idx
  ON event_applications (event_id, student_status_verification);

CREATE TABLE application_email_verifications (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  application_id bigint NOT NULL,
  event_id bigint NOT NULL,
  target_email text NOT NULL,
  mailbox_channel text NOT NULL,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  invalidated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT application_email_verifications_app_event_fk
    FOREIGN KEY (application_id, event_id)
    REFERENCES event_applications (id, event_id)
    ON DELETE CASCADE,
  CONSTRAINT application_email_verifications_target_email_lowercase_check
    CHECK (target_email = lower(btrim(target_email))),
  CONSTRAINT application_email_verifications_mailbox_channel_check
    CHECK (
      (mailbox_channel = 'baun_outlook' AND target_email ~ '^[^@\s]+@ogr\.balikesir\.edu\.tr$')
      OR (mailbox_channel = 'baun_student_mail' AND target_email ~ '^[^@\s]+@baun\.edu\.tr$')
    ),
  CONSTRAINT application_email_verifications_hash_format_check
    CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  CONSTRAINT application_email_verifications_expiry_after_creation_check
    CHECK (expires_at > created_at),
  CONSTRAINT application_email_verifications_state_exclusive_check
    CHECK (NOT (consumed_at IS NOT NULL AND invalidated_at IS NOT NULL))
);

CREATE INDEX application_email_verifications_app_active_idx
  ON application_email_verifications (application_id, consumed_at, invalidated_at);

CREATE TABLE application_documents (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  application_id bigint NOT NULL,
  event_id bigint NOT NULL,
  owner_user_id text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  document_kind text NOT NULL,
  original_filename text NOT NULL,
  safe_storage_name text NOT NULL UNIQUE,
  storage_relative_path text NOT NULL UNIQUE,
  storage_zone text NOT NULL DEFAULT 'quarantine',
  declared_mime_type text NOT NULL,
  detected_mime_type text NOT NULL,
  byte_size bigint NOT NULL,
  sha256 text NOT NULL,
  scan_status text NOT NULL DEFAULT 'pending',
  scan_adapter text NOT NULL DEFAULT 'unconfigured',
  scan_detail text NOT NULL DEFAULT '',
  scanned_at timestamptz,
  retention_policy_status text NOT NULL DEFAULT 'pending_user_decision',
  retention_expires_at timestamptz,
  is_active boolean NOT NULL DEFAULT true,
  deleted_at timestamptz,
  deleted_by text REFERENCES "user" ("id") ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT application_documents_app_event_fk
    FOREIGN KEY (application_id, event_id)
    REFERENCES event_applications (id, event_id)
    ON DELETE CASCADE,
  CONSTRAINT application_documents_kind_check
    CHECK (document_kind IN ('transcript', 'student_certificate')),
  CONSTRAINT application_documents_original_filename_nonempty_check
    CHECK (btrim(original_filename) <> ''),
  CONSTRAINT application_documents_safe_name_format_check
    CHECK (safe_storage_name ~ '^[a-f0-9]{32}\.pdf$'),
  CONSTRAINT application_documents_relative_path_format_check
    CHECK (storage_relative_path ~ '^(quarantine|clean)/[a-f0-9]{32}\.pdf$'),
  CONSTRAINT application_documents_storage_zone_check
    CHECK (storage_zone IN ('quarantine', 'private_clean', 'deleted')),
  CONSTRAINT application_documents_mime_check
    CHECK (declared_mime_type = 'application/pdf' AND detected_mime_type = 'application/pdf'),
  CONSTRAINT application_documents_byte_size_check
    CHECK (byte_size > 0 AND byte_size <= 10485760),
  CONSTRAINT application_documents_sha256_format_check
    CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  CONSTRAINT application_documents_scan_status_check
    CHECK (scan_status IN ('pending', 'clean', 'rejected', 'error')),
  CONSTRAINT application_documents_zone_scan_consistency_check
    CHECK (
      (storage_zone = 'private_clean' AND scan_status = 'clean' AND deleted_at IS NULL AND storage_relative_path LIKE 'clean/%')
      OR (storage_zone = 'quarantine' AND deleted_at IS NULL AND storage_relative_path LIKE 'quarantine/%')
      OR (storage_zone = 'deleted' AND deleted_at IS NOT NULL AND is_active = false)
    ),
  CONSTRAINT application_documents_retention_policy_check
    CHECK (
      (retention_policy_status = 'pending_user_decision' AND retention_expires_at IS NULL)
      OR (retention_policy_status = 'approved_policy')
    )
);

CREATE UNIQUE INDEX application_documents_active_kind_unique
  ON application_documents (application_id, document_kind)
  WHERE is_active = true AND deleted_at IS NULL;

CREATE INDEX application_documents_event_owner_idx
  ON application_documents (event_id, owner_user_id, is_active);

CREATE TABLE email_outbox (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  deduplication_key text NOT NULL UNIQUE,
  event_id bigint REFERENCES events (id) ON DELETE SET NULL,
  application_id bigint REFERENCES event_applications (id) ON DELETE SET NULL,
  recipient_email text NOT NULL,
  mailbox_channel text NOT NULL,
  message_type text NOT NULL,
  subject text NOT NULL,
  body_text text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  attempt_count integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 3,
  next_attempt_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_error text NOT NULL DEFAULT '',
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT email_outbox_dedup_nonempty_check
    CHECK (btrim(deduplication_key) <> ''),
  CONSTRAINT email_outbox_recipient_lowercase_check
    CHECK (recipient_email = lower(btrim(recipient_email))),
  CONSTRAINT email_outbox_mailbox_channel_check
    CHECK (
      (mailbox_channel = 'baun_outlook' AND recipient_email ~ '^[^@\s]+@ogr\.balikesir\.edu\.tr$')
      OR (mailbox_channel = 'baun_student_mail' AND recipient_email ~ '^[^@\s]+@baun\.edu\.tr$')
    ),
  CONSTRAINT email_outbox_message_type_check
    CHECK (message_type IN (
      'email_verification',
      'application_received',
      'application_updated',
      'student_status_reviewed'
    )),
  CONSTRAINT email_outbox_subject_nonempty_check
    CHECK (btrim(subject) <> ''),
  CONSTRAINT email_outbox_body_nonempty_check
    CHECK (btrim(body_text) <> ''),
  CONSTRAINT email_outbox_status_check
    CHECK (status IN ('pending', 'processing', 'sent', 'retry_scheduled', 'failed')),
  CONSTRAINT email_outbox_attempts_check
    CHECK (attempt_count >= 0 AND max_attempts BETWEEN 1 AND 10),
  CONSTRAINT email_outbox_sent_consistency_check
    CHECK (
      (status = 'sent' AND sent_at IS NOT NULL)
      OR (status <> 'sent' AND sent_at IS NULL)
    )
);

CREATE INDEX email_outbox_dispatch_idx
  ON email_outbox (status, next_attempt_at, id);

CREATE INDEX email_outbox_application_idx
  ON email_outbox (application_id, created_at DESC);

CREATE TABLE synthetic_local_mailbox_messages (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  outbox_id bigint NOT NULL UNIQUE REFERENCES email_outbox (id) ON DELETE CASCADE,
  recipient_email text NOT NULL,
  mailbox_channel text NOT NULL,
  mailbox_portal_label text NOT NULL,
  subject text NOT NULL,
  body_text text NOT NULL,
  delivered_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT synthetic_local_mailbox_channel_check
    CHECK (mailbox_channel IN ('baun_outlook', 'baun_student_mail')),
  CONSTRAINT synthetic_local_mailbox_portal_nonempty_check
    CHECK (btrim(mailbox_portal_label) <> '')
);

CREATE INDEX synthetic_local_mailbox_recipient_idx
  ON synthetic_local_mailbox_messages (recipient_email, delivered_at DESC);
