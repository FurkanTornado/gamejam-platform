import { toAppError } from '@/lib/errors/app-error';
import { findEventsByStatus, findVisitorEventBySlug } from '@/lib/events/event-repository';

export async function listPublishedEvents() {
  try {
    return await findEventsByStatus('published');
  } catch (error) {
    throw toAppError(error, 'EVENTS_UNAVAILABLE', 'Yayınlanmış etkinlikler yüklenemedi.');
  }
}

export async function listArchivedEvents() {
  try {
    return await findEventsByStatus('archived');
  } catch (error) {
    throw toAppError(error, 'EVENTS_UNAVAILABLE', 'Arşivlenmiş etkinlikler yüklenemedi.');
  }
}

export async function getVisitorEventBySlug(slug: string) {
  try {
    return await findVisitorEventBySlug(slug);
  } catch (error) {
    throw toAppError(error, 'EVENTS_UNAVAILABLE', 'Etkinlik yüklenemedi.');
  }
}
