import { getDatabasePool } from '@/lib/db/pool';

export type TrainingEventAccess = {
  id: string;
  slug: string;
  name: string;
  status: string;
  roleCode: string | null;
  isParticipant: boolean;
};

export async function findTrainingEventAccess(slug: string, userId: string): Promise<TrainingEventAccess | null> {
  const result = await getDatabasePool().query<TrainingEventAccess>(
    `SELECT e.id::text, e.slug, e.name, e.status,
            (SELECT em.role_code FROM event_memberships em
             WHERE em.event_id = e.id AND em.user_id = $2 AND em.status = 'active'
               AND em.role_code IN ('organizer','instructor','assistant','participant')
             ORDER BY CASE em.role_code WHEN 'organizer' THEN 0 WHEN 'instructor' THEN 1
                  WHEN 'assistant' THEN 2 ELSE 3 END LIMIT 1) AS "roleCode",
            EXISTS (SELECT 1 FROM event_memberships em
             WHERE em.event_id = e.id AND em.user_id = $2 AND em.status = 'active'
               AND em.role_code = 'participant') AS "isParticipant"
     FROM events e WHERE e.slug = $1 LIMIT 1`,
    [slug.trim(), userId],
  );
  return result.rows[0] ?? null;
}

export function getTrainingPool() {
  return getDatabasePool();
}
