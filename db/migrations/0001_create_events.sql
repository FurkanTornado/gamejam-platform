CREATE TABLE events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  event_year integer NOT NULL,
  description text NOT NULL,
  event_date date NOT NULL,
  status text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT events_slug_format_check
    CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  CONSTRAINT events_name_nonempty_check
    CHECK (btrim(name) <> ''),
  CONSTRAINT events_year_range_check
    CHECK (event_year BETWEEN 1900 AND 9999),
  CONSTRAINT events_description_nonempty_check
    CHECK (btrim(description) <> ''),
  CONSTRAINT events_year_matches_date_check
    CHECK (event_year = EXTRACT(YEAR FROM event_date)::integer),
  CONSTRAINT events_status_check
    CHECK (status IN ('draft', 'published', 'archived')),
  CONSTRAINT events_name_year_unique
    UNIQUE (name, event_year)
);

CREATE INDEX events_status_date_idx ON events (status, event_date, name);
