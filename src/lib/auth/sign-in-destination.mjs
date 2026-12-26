const ORGANIZER_RETURN_TO = '/organizer/events';
const APP_ORIGIN = 'http://gamejam.local';
const EVENT_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const APPLICANT_SECTIONS = new Set(['apply', 'participation', 'training', 'payouts', 'team', 'support', 'announcements', 'social', 'jury', 'vote', 'results', 'certificates']);

/**
 * Build a return target from a known sign-in context rather than a request URL.
 * The event slug follows the same canonical grammar enforced by event management.
 *
 * @param {'organizer' | 'applicant'} [mode='organizer']
 * @param {string} [eventSlug]
 * @param {'apply' | 'participation' | 'training' | 'payouts' | 'team' | 'support' | 'announcements' | 'social' | 'jury' | 'vote' | 'results' | 'certificates'} [section='apply']
 */
export function getSignInReturnTo(mode = 'organizer', eventSlug, section = 'apply') {
  if (mode !== 'applicant' || typeof eventSlug !== 'string' ||
    eventSlug.length > 120 || !EVENT_SLUG_PATTERN.test(eventSlug)) {
    return ORGANIZER_RETURN_TO;
  }

  if (typeof section !== 'string' || !APPLICANT_SECTIONS.has(section)) {
    return ORGANIZER_RETURN_TO;
  }

  const target = `/events/${eventSlug}/${section}`;
  const parsed = new URL(target, APP_ORIGIN);
  if (parsed.origin !== APP_ORIGIN || parsed.pathname !== target || parsed.search || parsed.hash) {
    return ORGANIZER_RETURN_TO;
  }

  return parsed.pathname;
}
