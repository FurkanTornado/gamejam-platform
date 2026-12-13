CREATE TABLE roles (
  code text PRIMARY KEY,
  display_name text NOT NULL,
  scope_type text NOT NULL,
  pdf_name_verified boolean NOT NULL DEFAULT false,
  CONSTRAINT roles_code_check
    CHECK (code IN (
      'system_admin',
      'organizer',
      'instructor',
      'assistant',
      'jury',
      'participant',
      'applicant',
      'visitor'
    )),
  CONSTRAINT roles_display_name_nonempty_check
    CHECK (btrim(display_name) <> ''),
  CONSTRAINT roles_scope_type_check
    CHECK (scope_type IN ('global', 'event', 'public'))
);

INSERT INTO roles (code, display_name, scope_type, pdf_name_verified) VALUES
  ('system_admin', 'Sistem Yöneticisi', 'global', false),
  ('organizer', 'Organizatör', 'event', false),
  ('instructor', 'Eğitmen', 'event', false),
  ('assistant', 'Eğitmen Yardımcısı', 'event', false),
  ('jury', 'Jüri', 'event', false),
  ('participant', 'Katılımcı', 'event', false),
  ('applicant', 'Aday', 'event', false),
  ('visitor', 'Ziyaretçi', 'public', false)
ON CONFLICT (code) DO NOTHING;

CREATE TABLE user_profiles (
  user_id text PRIMARY KEY REFERENCES "user" ("id") ON DELETE CASCADE,
  display_name text NOT NULL,
  account_status text NOT NULL DEFAULT 'active',
  deactivated_at timestamptz,
  deactivated_by text REFERENCES "user" ("id") ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT user_profiles_display_name_nonempty_check
    CHECK (btrim(display_name) <> ''),
  CONSTRAINT user_profiles_status_check
    CHECK (account_status IN ('active', 'inactive', 'pending_activation')),
  CONSTRAINT user_profiles_deactivated_at_consistency_check
    CHECK (
      (account_status = 'inactive' AND deactivated_at IS NOT NULL)
      OR (account_status <> 'inactive' AND deactivated_at IS NULL)
    )
);

CREATE TABLE user_global_roles (
  user_id text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  role_code text NOT NULL REFERENCES roles (code) ON DELETE RESTRICT,
  assigned_by text REFERENCES "user" ("id") ON DELETE SET NULL,
  assigned_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, role_code),
  CONSTRAINT user_global_roles_scope_check
    CHECK (role_code = 'system_admin')
);

CREATE TABLE event_memberships (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id bigint NOT NULL REFERENCES events (id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  role_code text NOT NULL REFERENCES roles (code) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'active',
  assigned_by text REFERENCES "user" ("id") ON DELETE SET NULL,
  assigned_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  revoked_at timestamptz,
  CONSTRAINT event_memberships_role_scope_check
    CHECK (role_code IN ('organizer', 'instructor', 'assistant', 'jury', 'participant', 'applicant')),
  CONSTRAINT event_memberships_status_check
    CHECK (status IN ('active', 'revoked')),
  CONSTRAINT event_memberships_revoked_at_consistency_check
    CHECK (
      (status = 'revoked' AND revoked_at IS NOT NULL)
      OR (status = 'active' AND revoked_at IS NULL)
    ),
  CONSTRAINT event_memberships_event_user_role_unique
    UNIQUE (event_id, user_id, role_code)
);

CREATE INDEX event_memberships_user_event_status_idx
  ON event_memberships (user_id, event_id, status);

CREATE INDEX event_memberships_event_role_status_idx
  ON event_memberships (event_id, role_code, status);

CREATE TABLE event_resource_records (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id bigint NOT NULL REFERENCES events (id) ON DELETE CASCADE,
  owner_user_id text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  resource_type text NOT NULL,
  title text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT event_resource_records_type_check
    CHECK (resource_type IN ('event_workspace_note', 'member_private_note')),
  CONSTRAINT event_resource_records_title_nonempty_check
    CHECK (btrim(title) <> '')
);

CREATE INDEX event_resource_records_event_owner_idx
  ON event_resource_records (event_id, owner_user_id);

CREATE TABLE one_time_tokens (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  purpose text NOT NULL,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT one_time_tokens_purpose_check
    CHECK (purpose IN ('account_activation', 'password_reset')),
  CONSTRAINT one_time_tokens_hash_format_check
    CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  CONSTRAINT one_time_tokens_expiry_after_creation_check
    CHECK (expires_at > created_at)
);

CREATE INDEX one_time_tokens_user_purpose_idx
  ON one_time_tokens (user_id, purpose, consumed_at);

CREATE TABLE audit_logs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_user_id text REFERENCES "user" ("id") ON DELETE SET NULL,
  action text NOT NULL,
  resource_type text NOT NULL,
  resource_id text NOT NULL,
  event_id bigint REFERENCES events (id) ON DELETE SET NULL,
  outcome text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT audit_logs_action_nonempty_check
    CHECK (btrim(action) <> ''),
  CONSTRAINT audit_logs_resource_type_nonempty_check
    CHECK (btrim(resource_type) <> ''),
  CONSTRAINT audit_logs_resource_id_nonempty_check
    CHECK (btrim(resource_id) <> ''),
  CONSTRAINT audit_logs_outcome_check
    CHECK (outcome IN ('allowed', 'denied', 'succeeded', 'failed'))
);

CREATE INDEX audit_logs_event_created_idx
  ON audit_logs (event_id, created_at DESC);

CREATE INDEX audit_logs_actor_created_idx
  ON audit_logs (actor_user_id, created_at DESC);

CREATE INDEX audit_logs_resource_idx
  ON audit_logs (resource_type, resource_id);
