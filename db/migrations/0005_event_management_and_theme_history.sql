ALTER TABLE events
  ADD COLUMN location text NOT NULL DEFAULT '',
  ADD COLUMN contact_email text NOT NULL DEFAULT '',
  ADD COLUMN rules text NOT NULL DEFAULT '',
  ADD COLUMN registration_open_date date,
  ADD COLUMN registration_close_date date,
  ADD COLUMN settings jsonb NOT NULL DEFAULT '{
    "stages": [],
    "categories": [],
    "calendar": [],
    "sponsors": [],
    "instructors": [],
    "organizers": [],
    "faqs": [],
    "visibility": {
      "public": true,
      "showSponsors": true,
      "showInstructors": true,
      "showOrganizers": true,
      "showCountdown": true
    }
  }'::jsonb,
  ADD CONSTRAINT events_settings_object_check
    CHECK ((
      jsonb_typeof(settings) = 'object'
      AND settings ?& ARRAY[
        'stages', 'categories', 'calendar', 'sponsors', 'instructors',
        'organizers', 'faqs', 'visibility'
      ]
      AND jsonb_typeof(settings->'stages') = 'array'
      AND jsonb_typeof(settings->'categories') = 'array'
      AND jsonb_typeof(settings->'calendar') = 'array'
      AND jsonb_typeof(settings->'sponsors') = 'array'
      AND jsonb_typeof(settings->'instructors') = 'array'
      AND jsonb_typeof(settings->'organizers') = 'array'
      AND jsonb_typeof(settings->'faqs') = 'array'
      AND jsonb_typeof(settings->'visibility') = 'object'
      AND COALESCE(settings->'visibility'->>'public' IN ('true', 'false'), false)
      AND COALESCE(settings->'visibility'->>'showSponsors' IN ('true', 'false'), false)
      AND COALESCE(settings->'visibility'->>'showInstructors' IN ('true', 'false'), false)
      AND COALESCE(settings->'visibility'->>'showOrganizers' IN ('true', 'false'), false)
      AND COALESCE(settings->'visibility'->>'showCountdown' IN ('true', 'false'), false)
    ) IS TRUE),
  ADD CONSTRAINT events_registration_window_check
    CHECK (
      registration_open_date IS NULL
      OR registration_close_date IS NULL
      OR registration_open_date <= registration_close_date
    );

CREATE TABLE event_theme_versions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id bigint NOT NULL REFERENCES events (id) ON DELETE RESTRICT,
  version integer NOT NULL,
  theme jsonb NOT NULL,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT event_theme_versions_version_positive_check CHECK (version > 0),
  CONSTRAINT event_theme_versions_theme_object_check CHECK ((
    jsonb_typeof(theme) = 'object'
    AND theme ?& ARRAY[
      'accentColor', 'backgroundColor', 'surfaceColor', 'textColor',
      'fontFamily', 'homeLayout', 'logoPath', 'coverPath', 'backgroundPath'
    ]
    AND COALESCE(theme->>'accentColor' ~ '^#[0-9A-Fa-f]{6}$', false)
    AND COALESCE(theme->>'backgroundColor' ~ '^#[0-9A-Fa-f]{6}$', false)
    AND COALESCE(theme->>'surfaceColor' ~ '^#[0-9A-Fa-f]{6}$', false)
    AND COALESCE(theme->>'textColor' ~ '^#[0-9A-Fa-f]{6}$', false)
    AND COALESCE(theme->>'fontFamily' IN ('system', 'serif', 'mono', 'display'), false)
    AND COALESCE(theme->>'homeLayout' IN ('hero', 'compact', 'editorial'), false)
  ) IS TRUE),
  CONSTRAINT event_theme_versions_event_version_unique UNIQUE (event_id, version),
  CONSTRAINT event_theme_versions_id_event_unique UNIQUE (id, event_id)
);

INSERT INTO event_theme_versions (event_id, version, theme)
SELECT id, 1, '{
  "accentColor": "#3157e8",
  "backgroundColor": "#f7f8fa",
  "surfaceColor": "#ffffff",
  "textColor": "#17202c",
  "fontFamily": "system",
  "homeLayout": "hero",
  "logoPath": "",
  "coverPath": "",
  "backgroundPath": ""
}'::jsonb
FROM events;

ALTER TABLE events
  ADD COLUMN current_theme_version_id bigint,
  ADD CONSTRAINT events_current_theme_same_event_fk
    FOREIGN KEY (current_theme_version_id, id)
    REFERENCES event_theme_versions (id, event_id);

UPDATE events AS event
SET current_theme_version_id = theme.id
FROM event_theme_versions AS theme
WHERE theme.event_id = event.id
  AND theme.version = 1;

CREATE FUNCTION reject_event_theme_version_mutation() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'event theme versions are immutable';
END;
$$;

CREATE TRIGGER event_theme_versions_append_only
  BEFORE UPDATE OR DELETE ON event_theme_versions
  FOR EACH ROW EXECUTE FUNCTION reject_event_theme_version_mutation();

CREATE FUNCTION initialize_event_theme_version() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  theme_id bigint;
BEGIN
  INSERT INTO event_theme_versions (event_id, version, theme)
  VALUES (NEW.id, 1, '{
    "accentColor": "#3157e8",
    "backgroundColor": "#f7f8fa",
    "surfaceColor": "#ffffff",
    "textColor": "#17202c",
    "fontFamily": "system",
    "homeLayout": "hero",
    "logoPath": "",
    "coverPath": "",
    "backgroundPath": ""
  }'::jsonb)
  RETURNING id INTO theme_id;

  UPDATE events SET current_theme_version_id = theme_id WHERE id = NEW.id;
  RETURN NEW;
END;
$$;

CREATE TRIGGER events_initialize_theme
  AFTER INSERT ON events
  FOR EACH ROW EXECUTE FUNCTION initialize_event_theme_version();

CREATE INDEX event_theme_versions_event_created_idx
  ON event_theme_versions (event_id, version DESC);
