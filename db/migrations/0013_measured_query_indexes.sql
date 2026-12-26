-- Measured W06 organizer and visitor query paths from the 2,000-row synthetic fixture.
CREATE INDEX events_public_feed_idx
  ON events (status, event_date DESC, name ASC)
  WHERE settings #>> '{visibility,public}' = 'true';

CREATE INDEX event_applications_review_recent_idx
  ON event_applications (event_id, created_at DESC)
  INCLUDE (id, application_status, applicant_user_id)
  WHERE application_status IN ('submitted', 'under_review');

DROP INDEX IF EXISTS event_games_public_idx;
CREATE INDEX event_games_public_idx
  ON event_games (event_id, slug)
  INCLUDE (id, published_version_id)
  WHERE published_version_id IS NOT NULL AND NOT is_demo;

CREATE INDEX event_public_votes_event_recent_idx
  ON event_public_votes (event_id, updated_at DESC, id DESC);

CREATE INDEX event_public_vote_history_event_review_idx
  ON event_public_vote_history (event_id, id DESC)
  WHERE action IN ('invalidated', 'reinstated');
