import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { insertAuditLog } from '@/lib/auth/auth-repository';
import type { AuthenticatedPrincipal } from '@/lib/auth/roles';
import { AppError, toAppError } from '@/lib/errors/app-error';
import { enqueueOutboxEmail } from '@/lib/applications/outbox-repository';
import { resolveDocumentScannerAdapter } from '@/lib/applications/document-scanner';
import { promoteQuarantineDocumentToClean, removePrivateDocumentFile, writeQuarantineDocumentFile } from '@/lib/applications/private-storage';
import { isDatabaseId } from '@/lib/applications/validation';
import { findTrainingEventAccess, getTrainingPool } from '@/lib/training/training-repository';

const TRAINING_ROLES = ['organizer', 'instructor', 'assistant', 'participant'] as const;
type Role = (typeof TRAINING_ROLES)[number];
type Access = { id: string; slug: string; name: string; status: string; roleCode: Role; isParticipant: boolean };
type AttendanceStatus = 'present' | 'late' | 'absent' | 'excused';

function requireDatabaseId(value: unknown, label: string): string {
  if (!isDatabaseId(value)) {
    throw new AppError('VALIDATION_ERROR', `${label} kimliği geçersiz.`);
  }
  return value;
}

function assertNoNul(value: string, label: string): void {
  if (value.includes('\0')) {
    throw new AppError('VALIDATION_ERROR', `${label} geçersiz karakter içeriyor.`);
  }
}

async function access(principal: AuthenticatedPrincipal, slug: string): Promise<Access> {
  if (typeof slug !== 'string') throw new AppError('VALIDATION_ERROR', 'Etkinlik adresi geçersiz.');
  assertNoNul(slug, 'Etkinlik adresi');
  const event = await findTrainingEventAccess(slug, principal.userId);
  if (!event || !event.roleCode || !TRAINING_ROLES.includes(event.roleCode as Role)) {
    throw new AppError('NOT_FOUND', 'Etkinlik veya eğitim alanı bulunamadı.');
  }
  const roleCode = event.roleCode as Role;
  if (event.status === 'draft' && roleCode !== 'organizer') {
    throw new AppError('NOT_FOUND', 'Etkinlik veya eğitim alanı bulunamadı.');
  }
  return { ...event, roleCode, isParticipant: Boolean(event.isParticipant) };
}

export async function assertCanUploadTrainingPdf(principal: AuthenticatedPrincipal, slug: string): Promise<void> {
  const a = await access(principal, slug);
  if (a.roleCode === 'participant') {
    throw new AppError('FORBIDDEN', 'Katılımcı materyal ekleyemez.');
  }
}

function isBelowAttendanceThreshold(attended: number, denominator: number, threshold: number): boolean {
  if (denominator <= 0) return false;
  const text = String(threshold);
  if (/^\d+(?:\.\d{1,8})?$/.test(text)) {
    const dotIndex = text.indexOf('.');
    const decimals = dotIndex >= 0 ? text.length - dotIndex - 1 : 0;
    const scale = 10 ** decimals;
    const scaledThreshold = Number(dotIndex >= 0 ? `${text.slice(0, dotIndex)}${text.slice(dotIndex + 1)}` : text);
    return attended * 100 * scale < scaledThreshold * denominator;
  }
  return (attended / denominator) * 100 < threshold;
}

function computeAttendanceSummary(
  rows: Array<{ trainingStatus: string; status: string | null }>,
  threshold: number,
) {
  const eligible = rows.filter((x) => x.trainingStatus !== 'cancelled' && x.status !== null && x.status !== 'excused');
  const denominator = eligible.length;
  const attended = eligible.filter((x) => x.status === 'present' || x.status === 'late').length;
  const rate = denominator ? Math.round((attended / denominator) * 10000) / 100 : null;
  const belowThreshold = isBelowAttendanceThreshold(attended, denominator, threshold);
  return { threshold, denominator, attended, rate, belowThreshold };
}

function organizerOnly(a: Access) {
  if (a.roleCode !== 'organizer') throw new AppError('FORBIDDEN', 'Bu işlem için organizatör yetkisi gerekir.');
}

async function transaction<T>(eventId: string, work: (client: import('pg').PoolClient) => Promise<T>): Promise<T> {
  const client = await getTrainingPool().connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT id FROM events WHERE id = $1::bigint FOR UPDATE', [eventId]);
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof AppError) throw error;
    throw toAppError(error, 'INTERNAL', 'Eğitim işlemi tamamlanamadı.');
  } finally { client.release(); }
}

function cleanText(value: unknown, max: number, label: string, required = false): string {
  if (typeof value !== 'string') throw new AppError('VALIDATION_ERROR', `${label} metin olmalıdır.`);
  assertNoNul(value, label);
  const text = value.trim();
  if (required && !text) throw new AppError('VALIDATION_ERROR', `${label} gereklidir.`);
  if (text.length > max) throw new AppError('VALIDATION_ERROR', `${label} çok uzun.`);
  return text;
}

function parseIntegerInRange(value: unknown, min: number, max: number, message: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new AppError('VALIDATION_ERROR', message);
  }
  return value;
}

function parseLocalTurkeyDate(value: unknown): string {
  if (typeof value !== 'string') {
    throw new AppError('VALIDATION_ERROR', 'Tarih ve saat Türkiye saatine göre girilmelidir.');
  }
  assertNoNul(value, 'Tarih ve saat');
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) {
    throw new AppError('VALIDATION_ERROR', 'Tarih ve saat Türkiye saatine göre girilmelidir.');
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) {
    throw new AppError('VALIDATION_ERROR', 'Tarih veya saat geçersiz.');
  }
  const check = new Date(Date.UTC(year, month - 1, day, hour, minute));
  if (
    !Number.isFinite(check.getTime()) ||
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day ||
    check.getUTCHours() !== hour ||
    check.getUTCMinutes() !== minute
  ) {
    throw new AppError('VALIDATION_ERROR', 'Tarih veya saat geçersiz.');
  }
  const date = new Date(`${value}:00+03:00`);
  if (!Number.isFinite(date.getTime())) throw new AppError('VALIDATION_ERROR', 'Tarih veya saat geçersiz.');
  return date.toISOString();
}

function parseStaff(value: unknown): Array<{ userId: string; roleCode: 'instructor' | 'assistant' }> {
  if (!Array.isArray(value) || value.length > 30) throw new AppError('VALIDATION_ERROR', 'Eğitmen ve yardımcı listesi geçersiz.');
  const seen = new Set<string>();
  return value.map((row) => {
    if (!row || typeof row !== 'object') throw new AppError('VALIDATION_ERROR', 'Görevli bilgisi geçersiz.');
    const item = row as Record<string, unknown>;
    const userId = cleanText(item.userId, 120, 'Görevli');
    const roleCode = item.roleCode;
    if (!userId || (roleCode !== 'instructor' && roleCode !== 'assistant')) throw new AppError('VALIDATION_ERROR', 'Görevli türü geçersiz.');
    const key = `${userId}:${roleCode}`;
    if (seen.has(key)) throw new AppError('VALIDATION_ERROR', 'Aynı görevli iki kez eklenemez.');
    seen.add(key);
    return { userId, roleCode };
  });
}

async function assertAssignedStaff(client: import('pg').PoolClient, eventId: string, staff: ReturnType<typeof parseStaff>) {
  for (const member of staff) {
    const result = await client.query(
      `SELECT 1 FROM event_memberships WHERE event_id=$1::bigint AND user_id=$2 AND role_code=$3 AND status='active'`,
      [eventId, member.userId, member.roleCode],
    );
    if (!result.rowCount) throw new AppError('VALIDATION_ERROR', 'Seçilen görevlinin etkin üyeliği bulunamadı.');
  }
}

async function syncStaff(client: import('pg').PoolClient, eventId: string, trainingId: string, staff: ReturnType<typeof parseStaff>, minutes: number) {
  await assertAssignedStaff(client, eventId, staff);
  const old = await client.query<{ user_id: string; role_code: string }>(
    `SELECT ts.user_id, ts.role_code FROM training_staff ts WHERE ts.training_id=$1::bigint`, [trainingId],
  );
  const wanted = new Set(staff.map((x) => `${x.userId}:${x.roleCode}`));
  for (const previous of old.rows) {
    if (!wanted.has(`${previous.user_id}:${previous.role_code}`)) {
      const payout = await client.query(`SELECT status FROM instructor_payouts WHERE training_id=$1::bigint AND staff_user_id=$2 AND role_code=$3`, [trainingId, previous.user_id, previous.role_code]);
      if (payout.rows.some((row) => row.status !== 'pending')) throw new AppError('CONFLICT', 'Onaylanmış hakedişi olan görevli kaldırılamaz.');
      await client.query(`DELETE FROM training_staff WHERE training_id=$1::bigint AND user_id=$2 AND role_code=$3`, [trainingId, previous.user_id, previous.role_code]);
    }
  }
  for (const member of staff) {
    await client.query(
      `INSERT INTO training_staff(event_id,training_id,user_id,role_code) VALUES($1::bigint,$2::bigint,$3,$4) ON CONFLICT DO NOTHING`,
      [eventId, trainingId, member.userId, member.roleCode],
    );
    await client.query(
      `INSERT INTO instructor_payouts(event_id,training_id,staff_user_id,role_code,planned_minutes)
       VALUES($1::bigint,$2::bigint,$3,$4,$5) ON CONFLICT(training_id,staff_user_id,role_code) DO UPDATE SET planned_minutes=EXCLUDED.planned_minutes, updated_at=CURRENT_TIMESTAMP WHERE instructor_payouts.status='pending'`,
      [eventId, trainingId, member.userId, member.roleCode, minutes],
    );
  }
}

async function requireTraining(client: import('pg').PoolClient, eventId: string, trainingId: string, lock = true) {
  const result = await client.query(
    `SELECT id::text,event_id::text,title,description,starts_at::text AS starts_at,location,planned_minutes,status
     FROM training_sessions WHERE event_id=$1::bigint AND id=$2::bigint ${lock ? 'FOR UPDATE' : ''}`,
    [eventId, trainingId],
  );
  if (!result.rows[0]) throw new AppError('NOT_FOUND', 'Eğitim bulunamadı.');
  return result.rows[0];
}

async function requireActiveTraining(client: import('pg').PoolClient, eventId: string, trainingId: string, cancelledMessage: string) {
  const training = await requireTraining(client, eventId, trainingId, true);
  if (training.status === 'cancelled') throw new AppError('CONFLICT', cancelledMessage);
  return training;
}

async function requireAssignedStaff(client: import('pg').PoolClient, eventId: string, trainingId: string, userId: string) {
  const result = await client.query(
    `SELECT 1 FROM training_staff ts JOIN event_memberships em ON em.event_id=ts.event_id AND em.user_id=ts.user_id AND em.role_code=ts.role_code
     WHERE ts.event_id=$1::bigint AND ts.training_id=$2::bigint AND ts.user_id=$3 AND em.status='active'`,
    [eventId, trainingId, userId],
  );
  return Boolean(result.rowCount);
}

export async function getTrainingDashboard(principal: AuthenticatedPrincipal, slug: string) {
  const a = await access(principal, slug);
  const pool = getTrainingPool();
  const [sessions, settings, staff, members] = await Promise.all([
    pool.query(
      `SELECT t.id::text,t.title,t.description,t.starts_at::text AS "startsAt",t.location,t.planned_minutes AS "plannedMinutes",t.status,
        COALESCE((SELECT json_agg(json_build_object('userId',s.user_id,'name',u.name,'roleCode',s.role_code) ORDER BY s.role_code,u.name)
          FROM training_staff s JOIN "user" u ON u.id=s.user_id WHERE s.training_id=t.id),'[]'::json) AS staff,
        (SELECT count(*)::int FROM training_attendance at WHERE at.training_id=t.id) AS "markedCount",
        (SELECT json_build_object('status',at.status,'reason',at.reason) FROM training_attendance at WHERE at.training_id=t.id AND at.user_id=$2) AS "myAttendance",
        (SELECT round(avg(r.rating)::numeric,1) FROM training_reviews r WHERE r.training_id=t.id) AS "averageRating"
       FROM training_sessions t WHERE t.event_id=$1::bigint ORDER BY t.starts_at,t.id`, [a.id, principal.userId],
    ),
    pool.query(`SELECT attendance_threshold::float AS threshold FROM event_training_settings WHERE event_id=$1::bigint`, [a.id]),
    pool.query(`SELECT em.user_id AS "userId",u.name,em.role_code AS "roleCode" FROM event_memberships em JOIN "user" u ON u.id=em.user_id WHERE em.event_id=$1::bigint AND em.status='active' AND em.role_code IN ('instructor','assistant') ORDER BY u.name`, [a.id]),
    a.roleCode === 'organizer' || a.roleCode === 'instructor' || a.roleCode === 'assistant'
      ? pool.query(`SELECT em.user_id AS "userId",u.name FROM event_memberships em JOIN "user" u ON u.id=em.user_id WHERE em.event_id=$1::bigint AND em.status='active' AND em.role_code='participant' ORDER BY u.name`, [a.id])
      : Promise.resolve({ rows: [] as Array<{ userId: string; name: string }> }),
  ]);
  const attendance = a.isParticipant ? await pool.query(
    `SELECT t.id::text AS "trainingId",t.title,t.status AS "trainingStatus",at.status,at.reason
     FROM training_sessions t LEFT JOIN training_attendance at ON at.training_id=t.id AND at.user_id=$2
     WHERE t.event_id=$1::bigint ORDER BY t.starts_at,t.id`, [a.id, principal.userId],
  ) : { rows: [] as Array<{ trainingId: string; title: string; trainingStatus: string; status: string | null; reason: string | null }> };
  const threshold = settings.rows[0]?.threshold ?? 75;
  const attendanceSummary = computeAttendanceSummary(attendance.rows, threshold);
  return {
    event: { id: a.id, slug: a.slug, name: a.name }, role: a.roleCode, isParticipant: a.isParticipant, currentUserId: principal.userId,
    threshold,
    attendanceSummary,
    sessions: sessions.rows,
    staffOptions: staff.rows,
    participants: members.rows,
    attendance: attendance.rows,
  };
}

export async function createTraining(principal: AuthenticatedPrincipal, slug: string, input: Record<string, unknown>) {
  const a = await access(principal, slug); organizerOnly(a);
  const title=cleanText(input.title,160,'Başlık',true), description=cleanText(input.description ?? '',5000,'Açıklama');
  const startsAt=parseLocalTurkeyDate(input.startsAtLocal), location=cleanText(input.location,240,'Konum',true);
  const minutes=parseIntegerInRange(input.plannedMinutes,1,1440,'Süre 1 ile 1440 dakika arasında olmalıdır.');
  const staff=parseStaff(input.staff);
  const created = await transaction(a.id, async (client) => {
    const row = await client.query(`INSERT INTO training_sessions(event_id,title,description,starts_at,location,planned_minutes,created_by) VALUES($1::bigint,$2,$3,$4,$5,$6,$7) RETURNING id::text`, [a.id,title,description,startsAt,location,minutes,principal.userId]);
    const trainingId=row.rows[0].id;
    await syncStaff(client,a.id,trainingId,staff,minutes);
    return trainingId;
  });
  return { id: created };
}

async function notifyScheduleChange(client: import('pg').PoolClient, a: Access, trainingId: string, title: string, details: string, updatedAt: string) {
  const recipients = await client.query<{ id: string; email: string }>(
    `SELECT DISTINCT u.id, u.email FROM "user" u WHERE u.id IN (
       SELECT em.user_id FROM event_memberships em
       WHERE em.event_id=$1::bigint AND em.role_code='participant' AND em.status='active'
       UNION
       SELECT ts.user_id FROM training_staff ts
       JOIN event_memberships em
         ON em.event_id=ts.event_id AND em.user_id=ts.user_id AND em.role_code=ts.role_code
       WHERE ts.event_id=$1::bigint AND ts.training_id=$2::bigint AND em.status='active'
     )`, [a.id,trainingId],
  );
  for (const recipient of recipients.rows) {
    await enqueueOutboxEmail({
      deduplicationKey:`training:${trainingId}:${updatedAt}:${recipient.id}`,
      eventId:a.id, applicationId:null, recipientEmail:recipient.email, mailboxChannel:'event_notification',
      messageType:'training_schedule_changed', subject:`${a.name}: ${title}`,
      bodyText:`${title}\n${details}\nEtkinlik: ${a.name}`,
    },client);
  }
}

export async function updateTraining(principal: AuthenticatedPrincipal, slug: string, trainingId: string, input: Record<string, unknown>) {
  const a=await access(principal,slug); organizerOnly(a);
  const validTrainingId=requireDatabaseId(trainingId,'Eğitim');
  const title=cleanText(input.title,160,'Başlık',true),description=cleanText(input.description ?? '',5000,'Açıklama');
  const startsAt=parseLocalTurkeyDate(input.startsAtLocal),location=cleanText(input.location,240,'Konum',true);
  const minutes=parseIntegerInRange(input.plannedMinutes,1,1440,'Süre 1 ile 1440 dakika arasında olmalıdır.');
  const staff=parseStaff(input.staff);
  return transaction(a.id,async client=>{
    const before=await requireActiveTraining(client,a.id,validTrainingId,'İptal edilmiş eğitim düzenlenemez.');
    const scheduleChanged=new Date(before.starts_at).getTime()!==new Date(startsAt).getTime()||before.location!==location;
    const row=await client.query(`UPDATE training_sessions SET title=$3,description=$4,starts_at=$5,location=$6,planned_minutes=$7,updated_at=CURRENT_TIMESTAMP WHERE event_id=$1::bigint AND id=$2::bigint RETURNING updated_at::text`,[a.id,validTrainingId,title,description,startsAt,location,minutes]);
    await syncStaff(client,a.id,validTrainingId,staff,minutes);
    if(scheduleChanged)await notifyScheduleChange(client,a,validTrainingId,title,`Tarih/saat veya konum değişti. Yeni zaman: ${new Date(startsAt).toLocaleString('tr-TR',{timeZone:'Europe/Istanbul'})}; konum: ${location}.`,row.rows[0].updated_at);
    return {id:validTrainingId,notified:scheduleChanged};
  });
}

export async function cancelTraining(principal: AuthenticatedPrincipal, slug: string, trainingId: string) {
  const a=await access(principal,slug);organizerOnly(a);
  const validTrainingId=requireDatabaseId(trainingId,'Eğitim');
  return transaction(a.id,async client=>{
    const training=await requireTraining(client,a.id,validTrainingId);
    if(training.status==='cancelled')return {id:validTrainingId,notified:false};
    const result=await client.query(`UPDATE training_sessions SET status='cancelled',updated_at=CURRENT_TIMESTAMP WHERE id=$1::bigint RETURNING updated_at::text`,[validTrainingId]);
    await client.query(`DELETE FROM training_qr_codes WHERE training_id=$1::bigint`,[validTrainingId]);
    await notifyScheduleChange(client,a,validTrainingId,training.title,'Eğitim iptal edildi.',result.rows[0].updated_at);
    return {id:validTrainingId,notified:true};
  });
}

export async function setAttendanceThreshold(principal: AuthenticatedPrincipal, slug: string, threshold: unknown) {
  const a=await access(principal,slug);organizerOnly(a);
  if(typeof threshold!=='number'||!Number.isFinite(threshold)||threshold<0||threshold>100)throw new AppError('VALIDATION_ERROR','Devam eşiği 0 ile 100 arasında olmalıdır.');
  const value=threshold;
  await transaction(a.id,async client=>{await client.query(`INSERT INTO event_training_settings(event_id,attendance_threshold) VALUES($1::bigint,$2) ON CONFLICT(event_id) DO UPDATE SET attendance_threshold=EXCLUDED.attendance_threshold`,[a.id,value]);});
  return {threshold:value};
}

export async function listTrainingAttendance(principal: AuthenticatedPrincipal, slug: string, trainingId: string) {
  const a=await access(principal,slug);
  const validTrainingId=requireDatabaseId(trainingId,'Eğitim');
  return transaction(a.id,async client=>{
    await requireTraining(client,a.id,validTrainingId,false);
    if(a.roleCode!=='organizer'&&!await requireAssignedStaff(client,a.id,validTrainingId,principal.userId))throw new AppError('FORBIDDEN','Yalnız organizatör veya bu eğitimin görevlisi yoklamayı görebilir.');
    const result=await client.query(
      `SELECT em.user_id AS "userId",u.name,at.id::text AS "attendanceId",at.status,at.reason,at.updated_at::text AS "updatedAt",
              (SELECT count(*)::int FROM training_attendance_history h WHERE h.attendance_id=at.id) AS "historyCount"
       FROM event_memberships em JOIN "user" u ON u.id=em.user_id
       LEFT JOIN training_attendance at ON at.training_id=$2::bigint AND at.membership_id=em.id
       WHERE em.event_id=$1::bigint AND em.role_code='participant' AND em.status='active' ORDER BY u.name`,[a.id,validTrainingId]);
    return result.rows;
  });
}

async function writeAttendance(client: import('pg').PoolClient, eventId: string, trainingId: string, userId: string, actorId: string, status: AttendanceStatus, reason: string, correctionReason: string) {
  const membership=await client.query(`SELECT id FROM event_memberships WHERE event_id=$1::bigint AND user_id=$2 AND role_code='participant' AND status='active'`,[eventId,userId]);
  if(!membership.rowCount)throw new AppError('NOT_FOUND','Etkin katılımcı üyeliği bulunamadı.');
  const existing=await client.query(`SELECT id::text,status,reason FROM training_attendance WHERE training_id=$1::bigint AND user_id=$2 FOR UPDATE`,[trainingId,userId]);
  if(!existing.rowCount){
    await client.query(`INSERT INTO training_attendance(event_id,training_id,user_id,membership_id,status,reason,recorded_by) VALUES($1::bigint,$2::bigint,$3,$4,$5,$6,$7)`,[eventId,trainingId,userId,membership.rows[0].id,status,reason,actorId]);
    return {created:true};
  }
  if(!correctionReason)throw new AppError('CONFLICT','Bu kişi için yoklama zaten alınmış. Düzeltme gerekçesi girin.');
  await client.query(`INSERT INTO training_attendance_history(attendance_id,before_status,after_status,before_reason,after_reason,actor_user_id,change_reason) VALUES($1::bigint,$2,$3,$4,$5,$6,$7)`,[existing.rows[0].id,existing.rows[0].status,status,existing.rows[0].reason,reason,actorId,correctionReason]);
  await client.query(`UPDATE training_attendance SET status=$2,reason=$3,recorded_by=$4,updated_at=CURRENT_TIMESTAMP WHERE id=$1::bigint`,[existing.rows[0].id,status,reason,actorId]);
  return {created:false,corrected:true};
}

export async function recordManualAttendance(principal: AuthenticatedPrincipal, slug: string, trainingId: string, input: Record<string, unknown>) {
  const a=await access(principal,slug);
  const validTrainingId=requireDatabaseId(trainingId,'Eğitim');
  const userId=cleanText(input.userId,120,'Katılımcı',true),status=input.status;
  if(typeof status!=='string'||!['present','late','absent','excused'].includes(status))throw new AppError('VALIDATION_ERROR','Yoklama durumu geçersiz.');
  const reason=cleanText(input.reason??'',500,'Açıklama'), correctionReason=cleanText(input.correctionReason??'',500,'Düzeltme gerekçesi');
  if(status==='excused'&&!reason)throw new AppError('VALIDATION_ERROR','Mazeretli yoklamada açıklama gereklidir.');
  return transaction(a.id,async client=>{
    await requireActiveTraining(client,a.id,validTrainingId,'İptal edilmiş eğitimde yoklama alınamaz veya düzeltilemez.');
    if(a.roleCode!=='organizer'&&!await requireAssignedStaff(client,a.id,validTrainingId,principal.userId))throw new AppError('FORBIDDEN','Yalnız organizatör veya bu eğitimin görevlisi yoklama alabilir.');
    if(userId===principal.userId)throw new AppError('FORBIDDEN','Kendi yoklamanızı elle yazamaz veya düzeltemezsiniz.');
    const result=await writeAttendance(client,a.id,validTrainingId,userId,principal.userId,status as AttendanceStatus,reason,correctionReason);
    await insertAuditLog({actorUserId:principal.userId,action:'training:attendance_manual',resourceType:'training_attendance',resourceId:`${validTrainingId}:${userId}`,eventId:a.id,outcome:'succeeded',metadata:{status,corrected:Boolean(result.corrected)}},client);
    return result;
  });
}

export async function issueAttendanceQr(principal: AuthenticatedPrincipal, slug: string, trainingId: string, ttlSeconds: unknown) {
  const a=await access(principal,slug);organizerOnly(a);
  const validTrainingId=requireDatabaseId(trainingId,'Eğitim');
  const ttl=parseIntegerInRange(ttlSeconds,30,3600,'QR süresi 30 ile 3600 saniye arasında olmalıdır.');
  const code=randomBytes(32).toString('base64url'),hash=createHash('sha256').update(code).digest('hex');
  const result=await transaction(a.id,async client=>{
    await requireActiveTraining(client,a.id,validTrainingId,'İptal edilmiş eğitim için QR kodu oluşturulamaz.');
    const row=await client.query(`INSERT INTO training_qr_codes(training_id,code_hash,expires_at,issued_by) VALUES($1::bigint,$2,CURRENT_TIMESTAMP+($3::integer*INTERVAL '1 second'),$4) ON CONFLICT(training_id) DO UPDATE SET code_hash=EXCLUDED.code_hash,expires_at=EXCLUDED.expires_at,issued_by=EXCLUDED.issued_by,created_at=CURRENT_TIMESTAMP RETURNING expires_at::text`,[validTrainingId,hash,ttl,principal.userId]);
    await insertAuditLog({actorUserId:principal.userId,action:'training:qr_issue',resourceType:'training_session',resourceId:validTrainingId,eventId:a.id,outcome:'succeeded',metadata:{ttlSeconds:ttl}},client);
    return row.rows[0].expires_at as string;
  });
  return {code,expiresAt:result};
}

export async function submitAttendanceQr(principal: AuthenticatedPrincipal, slug: string, trainingId: string, codeValue: unknown) {
  const a=await access(principal,slug);
  const validTrainingId=requireDatabaseId(trainingId,'Eğitim');
  if(!a.isParticipant)throw new AppError('FORBIDDEN','QR yoklama yalnız etkin katılımcı üyeliği olan hesaplarla kullanılabilir.');
  const code=cleanText(codeValue,100,'QR kodu',true);const hash=createHash('sha256').update(code).digest('hex');
  return transaction(a.id,async client=>{
    await requireActiveTraining(client,a.id,validTrainingId,'İptal edilmiş eğitimde QR ile yoklama verilemez.');
    if(await requireAssignedStaff(client,a.id,validTrainingId,principal.userId))throw new AppError('FORBIDDEN','Görevli olduğunuz eğitimde QR ile katılımcı yoklaması veremezsiniz.');
    const qr=await client.query(`SELECT code_hash= $2 AS matches,expires_at<=CURRENT_TIMESTAMP AS expired FROM training_qr_codes WHERE training_id=$1::bigint`,[validTrainingId,hash]);
    if(!qr.rowCount||!qr.rows[0].matches){
      if(qr.rowCount&&qr.rows[0].expired)throw new AppError('VALIDATION_ERROR','QR kodunun süresi dolmuştur; yoklama oluşturulmadı.');
      throw new AppError('INVALID_TOKEN','QR kodu geçersiz veya yenilenmiş.');
    }
    if(qr.rows[0].expired)throw new AppError('VALIDATION_ERROR','QR kodunun süresi dolmuştur; yoklama oluşturulmadı.');
    const result=await writeAttendance(client,a.id,validTrainingId,principal.userId,principal.userId,'present','QR ile katılım','');
    if(!result.created)throw new AppError('CONFLICT','Bu eğitim için yoklamanız zaten alınmış.');
    await insertAuditLog({actorUserId:principal.userId,action:'training:attendance_qr',resourceType:'training_attendance',resourceId:`${validTrainingId}:${principal.userId}`,eventId:a.id,outcome:'succeeded',metadata:{}},client);
    return {status:'present'};
  });
}

export async function getAttendanceSummary(principal: AuthenticatedPrincipal, slug: string) {
  const a=await access(principal,slug);const pool=getTrainingPool();
  const [settings,rows]=await Promise.all([
    pool.query(`SELECT attendance_threshold::float AS threshold FROM event_training_settings WHERE event_id=$1::bigint`,[a.id]),
    pool.query<{ trainingId: string; title: string; trainingStatus: string; status: string | null }>(`SELECT t.id::text AS "trainingId",t.title,t.status AS "trainingStatus",at.status FROM training_sessions t LEFT JOIN training_attendance at ON at.training_id=t.id AND at.user_id=$2 WHERE t.event_id=$1::bigint ORDER BY t.starts_at`,[a.id,principal.userId]),
  ]);
  const threshold=settings.rows[0]?.threshold??75;
  return computeAttendanceSummary(rows.rows,threshold);
}

export async function addTrainingMaterial(principal: AuthenticatedPrincipal, slug: string, trainingId: string, input: Record<string, unknown>) {
  const a=await access(principal,slug);
  const validTrainingId=requireDatabaseId(trainingId,'Eğitim');
  const kind=input.kind;
  if(kind!=='note'&&kind!=='link')throw new AppError('VALIDATION_ERROR','Materyal türü geçersiz.');
  const title=cleanText(input.title,180,'Başlık',true);
  const content=cleanText(input.content??'',5000,'İçerik',kind==='note');
  let url: string|null=null;
  if(kind==='link'){
    try{const parsed=new URL(content);if(!['http:','https:'].includes(parsed.protocol))throw new Error();url=parsed.toString();}
    catch{throw new AppError('VALIDATION_ERROR','Bağlantı http veya https ile başlamalıdır.');}
  }
  return transaction(a.id,async client=>{
    await requireActiveTraining(client,a.id,validTrainingId,'İptal edilmiş eğitime yeni materyal eklenemez.');
    if(a.roleCode!=='organizer'&&!await requireAssignedStaff(client,a.id,validTrainingId,principal.userId))throw new AppError('FORBIDDEN','Yalnız organizatör veya bu eğitimin görevlisi materyal ekleyebilir.');
    const row=await client.query(`INSERT INTO training_materials(event_id,training_id,kind,title,body_text,url,created_by) VALUES($1::bigint,$2::bigint,$3,$4,$5,$6,$7) RETURNING id::text`,[a.id,validTrainingId,kind,title,kind==='note'?content:'',url,principal.userId]);
    return {id:row.rows[0].id};
  });
}

export async function uploadTrainingPdf(principal: AuthenticatedPrincipal, slug: string, trainingId: string, titleInput: string, file: { name: string; type: string; bytes: Buffer }) {
  const a=await access(principal,slug);
  if(a.roleCode==='participant')throw new AppError('FORBIDDEN','Katılımcı materyal ekleyemez.');
  const validTrainingId=requireDatabaseId(trainingId,'Eğitim');
  const title=cleanText(titleInput,180,'Başlık',true);
  assertNoNul(file.name,'Dosya adı');
  if(file.type!=='application/pdf'||file.bytes.length<12||file.bytes.length>10*1024*1024||!file.bytes.subarray(0,8).toString('latin1').startsWith('%PDF-')||!file.bytes.toString('latin1').includes('%%EOF'))throw new AppError('VALIDATION_ERROR','Yalnız geçerli, en fazla 10 MB boyutlu PDF kabul edilir.');
  const precheck=await getTrainingPool().query<{status:string}>(`SELECT status FROM training_sessions WHERE event_id=$1::bigint AND id=$2::bigint`,[a.id,validTrainingId]);
  if(!precheck.rowCount)throw new AppError('NOT_FOUND','Eğitim bulunamadı.');
  if(precheck.rows[0].status==='cancelled')throw new AppError('CONFLICT','İptal edilmiş eğitime yeni materyal eklenemez.');
  if(a.roleCode!=='organizer'){
    const staffCheck=await getTrainingPool().query(`SELECT 1 FROM training_staff ts JOIN event_memberships em ON em.event_id=ts.event_id AND em.user_id=ts.user_id AND em.role_code=ts.role_code WHERE ts.event_id=$1::bigint AND ts.training_id=$2::bigint AND ts.user_id=$3 AND em.status='active'`,[a.id,validTrainingId,principal.userId]);
    if(!staffCheck.rowCount)throw new AppError('FORBIDDEN','Yalnız organizatör veya bu eğitimin görevlisi materyal ekleyebilir.');
  }
  const safeName=randomUUID().replaceAll('-','')+'.pdf';const rel=`quarantine/${safeName}`;
  await writeQuarantineDocumentFile(safeName,file.bytes);
  try{
    const sha256=createHash('sha256').update(file.bytes).digest('hex');
    const verdict=await resolveDocumentScannerAdapter().scan({documentId:randomUUID(),safeStorageName:safeName,documentKind:'transcript',byteSize:file.bytes.length,sha256,content:file.bytes});
    if(verdict.verdict!=='clean')throw new AppError('FORBIDDEN','PDF güvenlik taramasından temiz geçmedi; dosya kapalı tutuldu.');
    const clean=await promoteQuarantineDocumentToClean(safeName);
    try{
      const result=await transaction(a.id,async client=>{
        await requireActiveTraining(client,a.id,validTrainingId,'İptal edilmiş eğitime yeni materyal eklenemez.');
        if(a.roleCode!=='organizer'&&!await requireAssignedStaff(client,a.id,validTrainingId,principal.userId))throw new AppError('FORBIDDEN','Yalnız organizatör veya bu eğitimin görevlisi materyal ekleyebilir.');
        const row=await client.query(`INSERT INTO training_materials(event_id,training_id,kind,title,storage_relative_path,scan_status,sha256,created_by) VALUES($1::bigint,$2::bigint,'pdf',$3,$4,'clean',$5,$6) RETURNING id::text`,[a.id,validTrainingId,title,clean.storageRelativePath,sha256,principal.userId]);
        return row.rows[0].id as string;
      });
      return {id:result,scanStatus:'clean'};
    }catch(error){await removePrivateDocumentFile(clean.storageRelativePath).catch(()=>{});throw error;}
  }catch(error){await removePrivateDocumentFile(rel).catch(()=>{});throw error;}
}

export async function listTrainingMaterials(principal: AuthenticatedPrincipal, slug: string, trainingId: string) {
  const a=await access(principal,slug);
  const validTrainingId=requireDatabaseId(trainingId,'Eğitim');
  const result=await getTrainingPool().query(`SELECT id::text,kind,title,body_text AS content,url,scan_status AS "scanStatus",created_at::text AS "createdAt" FROM training_materials WHERE event_id=$1::bigint AND training_id=$2::bigint AND (kind<>'pdf' OR scan_status='clean') ORDER BY created_at DESC`,[a.id,validTrainingId]);
  return result.rows;
}

export async function readTrainingPdf(principal: AuthenticatedPrincipal, slug: string, materialId: string) {
  const a=await access(principal,slug);
  const validMaterialId=requireDatabaseId(materialId,'Materyal');
  const result=await getTrainingPool().query(`SELECT storage_relative_path FROM training_materials WHERE event_id=$1::bigint AND id=$2::bigint AND kind='pdf' AND scan_status='clean'`,[a.id,validMaterialId]);
  if(!result.rowCount)throw new AppError('NOT_FOUND','Temiz eğitim PDF dosyası bulunamadı.');
  const {readCleanPrivateDocumentFile}=await import('@/lib/applications/private-storage');
  return readCleanPrivateDocumentFile(result.rows[0].storage_relative_path);
}

export async function createTrainingQuestion(principal: AuthenticatedPrincipal, slug: string, trainingId: string, questionInput: unknown) {
  const a=await access(principal,slug);
  const validTrainingId=requireDatabaseId(trainingId,'Eğitim');
  const question=cleanText(questionInput,2000,'Soru',true);
  if(!a.isParticipant)throw new AppError('FORBIDDEN','Soru yalnız etkin katılımcı üyeliği olan hesaplarla gönderilebilir.');
  return transaction(a.id,async client=>{
    await requireActiveTraining(client,a.id,validTrainingId,'İptal edilmiş eğitime yeni soru gönderilemez.');
    if(await requireAssignedStaff(client,a.id,validTrainingId,principal.userId))throw new AppError('FORBIDDEN','Görevli olduğunuz eğitime katılımcı olarak soru gönderemezsiniz.');
    const result=await client.query(`INSERT INTO training_questions(event_id,training_id,user_id,question) VALUES($1::bigint,$2::bigint,$3,$4) RETURNING id::text`,[a.id,validTrainingId,principal.userId,question]);
    return {id:result.rows[0].id as string};
  });
}

export async function answerTrainingQuestion(principal: AuthenticatedPrincipal, slug: string, questionId: string, answerInput: unknown) {
  const a=await access(principal,slug);
  const validQuestionId=requireDatabaseId(questionId,'Soru');
  const answer=cleanText(answerInput,3000,'Yanıt');
  return transaction(a.id,async client=>{
    const qLookup=await client.query<{training_id:string}>(`SELECT training_id::text FROM training_questions WHERE event_id=$1::bigint AND id=$2::bigint`,[a.id,validQuestionId]);
    if(!qLookup.rowCount)throw new AppError('NOT_FOUND','Soru bulunamadı.');
    const trainingId=qLookup.rows[0].training_id;
    await requireActiveTraining(client,a.id,trainingId,'İptal edilmiş eğitimde soru yanıtlanamaz.');
    if(a.roleCode!=='organizer'&&!await requireAssignedStaff(client,a.id,trainingId,principal.userId))throw new AppError('FORBIDDEN','Yalnız organizatör veya eğitim görevlisi yanıtlayabilir.');
    const updated=await client.query(`UPDATE training_questions SET answer=$3,answered_by=$4,updated_at=CURRENT_TIMESTAMP WHERE event_id=$1::bigint AND id=$2::bigint`,[a.id,validQuestionId,answer,principal.userId]);
    if(!updated.rowCount)throw new AppError('NOT_FOUND','Soru bulunamadı.');
    return {id:validQuestionId};
  });
}

export async function listTrainingQuestions(principal: AuthenticatedPrincipal, slug: string, trainingId: string) {
  const a=await access(principal,slug);
  const validTrainingId=requireDatabaseId(trainingId,'Eğitim');
  const result=await getTrainingPool().query(`SELECT q.id::text,q.question,q.answer,q.created_at::text AS "createdAt",u.name AS "askerName",q.user_id=$3 AS "isMine" FROM training_questions q JOIN "user" u ON u.id=q.user_id WHERE q.event_id=$1::bigint AND q.training_id=$2::bigint AND (q.answer<>'' OR q.user_id=$3 OR $4) ORDER BY q.created_at`,[a.id,validTrainingId,principal.userId,a.roleCode==='organizer'||a.roleCode==='instructor'||a.roleCode==='assistant']);
  return result.rows;
}

export async function saveTrainingReview(principal: AuthenticatedPrincipal, slug: string, trainingId: string, ratingValue: unknown, commentInput: unknown) {
  const a=await access(principal,slug);
  const validTrainingId=requireDatabaseId(trainingId,'Eğitim');
  if(!a.isParticipant)throw new AppError('FORBIDDEN','Yalnız etkin katılımcı üyeliği olanlar eğitim değerlendirebilir.');
  const rating=parseIntegerInRange(ratingValue,1,5,'Puan 1 ile 5 arasında olmalıdır.');
  const comment=cleanText(commentInput??'',3000,'Yorum');
  return transaction(a.id,async client=>{
    await requireActiveTraining(client,a.id,validTrainingId,'İptal edilmiş eğitim değerlendirilemez.');
    if(await requireAssignedStaff(client,a.id,validTrainingId,principal.userId))throw new AppError('FORBIDDEN','Görevli olduğunuz eğitimi katılımcı olarak değerlendiremezsiniz.');
    await client.query(`INSERT INTO training_reviews(event_id,training_id,user_id,rating,comment) VALUES($1::bigint,$2::bigint,$3,$4,$5) ON CONFLICT(training_id,user_id) DO UPDATE SET rating=EXCLUDED.rating,comment=EXCLUDED.comment,updated_at=CURRENT_TIMESTAMP`,[a.id,validTrainingId,principal.userId,rating,comment]);
    return {rating,comment};
  });
}

export async function getTrainingReview(principal: AuthenticatedPrincipal, slug: string, trainingId: string) {
  const a=await access(principal,slug);
  const validTrainingId=requireDatabaseId(trainingId,'Eğitim');
  if(!a.isParticipant)return null;
  const result=await getTrainingPool().query(`SELECT rating,comment,updated_at::text AS "updatedAt" FROM training_reviews WHERE event_id=$1::bigint AND training_id=$2::bigint AND user_id=$3`,[a.id,validTrainingId,principal.userId]);
  return result.rows[0]??null;
}

export async function getAttendanceHistory(principal: AuthenticatedPrincipal, slug: string, trainingId: string, userId: string) {
  const a=await access(principal,slug);
  const validTrainingId=requireDatabaseId(trainingId,'Eğitim');
  const validUserId=cleanText(userId,120,'Katılımcı',true);
  return transaction(a.id,async client=>{
    await requireTraining(client,a.id,validTrainingId,false);
    if(a.roleCode!=='organizer'&&!await requireAssignedStaff(client,a.id,validTrainingId,principal.userId))throw new AppError('FORBIDDEN','Yoklama geçmişine erişilemiyor.');
    const result=await client.query(
      `SELECT h.before_status AS "beforeStatus",h.after_status AS "afterStatus",h.before_reason AS "beforeReason",h.after_reason AS "afterReason",h.change_reason AS reason,h.changed_at::text AS "changedAt",u.name AS actor
       FROM training_attendance_history h
       JOIN training_attendance at ON at.id=h.attendance_id
       JOIN "user" u ON u.id=h.actor_user_id
       WHERE at.event_id=$1::bigint AND at.training_id=$2::bigint AND at.user_id=$3
       ORDER BY h.changed_at,h.id`,
      [a.id,validTrainingId,validUserId],
    );
    return result.rows;
  });
}
