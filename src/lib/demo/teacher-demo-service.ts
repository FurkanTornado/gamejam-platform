import type { AuthenticatedPrincipal } from '@/lib/auth/roles';
import { authorizeEventAction } from '@/lib/auth/authorization-service';
import { insertAuditLog } from '@/lib/auth/auth-repository';
import { getDatabasePool } from '@/lib/db/pool';
import { AppError, toAppError } from '@/lib/errors/app-error';
import { isDemoTeacherMode } from '@/lib/demo/teacher-mode.mjs';

export async function finishTeacherDemoJam(principal: AuthenticatedPrincipal, eventSlug: string) {
  if (!isDemoTeacherMode()) throw new AppError('NOT_FOUND', 'Bu demo işlemi kapalıdır.');
  const { event } = await authorizeEventAction(principal, eventSlug, 'event:manage_settings');
  const client = await getDatabasePool().connect();
  try {
    await client.query('BEGIN');
    const settings = await client.query<{ startedAt: string | null; endsAt: string | null; serverNow: string }>(
      `SELECT starts_at::text AS "startedAt", ends_at::text AS "endsAt", clock_timestamp()::text AS "serverNow"
       FROM event_jam_settings WHERE event_id = $1::bigint FOR UPDATE`,
      [event.id],
    );
    const current = settings.rows[0];
    if (!current) throw new AppError('NOT_FOUND', 'Yarışma ayarı bulunamadı.');
    if (!current.startedAt || Date.parse(current.startedAt) > Date.parse(current.serverNow)) {
      throw new AppError('CONFLICT', 'Yarışma başlamadan demo süresi tamamlanamaz.');
    }
    if (current.endsAt && Date.parse(current.endsAt) <= Date.parse(current.serverNow)) {
      await client.query('COMMIT');
      return { ended: true, alreadyEnded: true, endsAt: current.endsAt };
    }
    const updated = await client.query<{ endsAt: string }>(
      `UPDATE event_jam_settings
       SET ends_at = clock_timestamp() - interval '1 second', updated_at = clock_timestamp()
       WHERE event_id = $1::bigint
       RETURNING ends_at::text AS "endsAt"`,
      [event.id],
    );
    await insertAuditLog({
      actorUserId: principal.userId,
      action: 'teacher_demo:finish_jam',
      resourceType: 'event_jam_settings',
      resourceId: event.id,
      eventId: event.id,
      outcome: 'succeeded',
      metadata: { demoOnly: true, endedAt: updated.rows[0].endsAt },
    }, client);
    await client.query('COMMIT');
    return { ended: true, alreadyEnded: false, endsAt: updated.rows[0].endsAt };
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof AppError) throw error;
    throw toAppError(error, 'INTERNAL', 'Hoca demosu yarışma süresi tamamlanamadı.');
  } finally {
    client.release();
  }
}
