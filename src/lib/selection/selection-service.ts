import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { PoolClient } from 'pg';
import { getDatabasePool } from '@/lib/db/pool';
import { authorizeEventAction } from '@/lib/auth/authorization-service';
import { insertAuditLog } from '@/lib/auth/auth-repository';
import type { AuthenticatedPrincipal } from '@/lib/auth/roles';
import { AppError, toAppError } from '@/lib/errors/app-error';
import { findManagedEventBySlug } from '@/lib/events/event-management-repository';
import { isDatabaseId } from '@/lib/applications/validation';
import { lockApplicationByIdInEvent, listActiveDocumentsForApplication, toPublicDocumentMetadata } from '@/lib/applications/application-repository';
import { enqueueOutboxEmail } from '@/lib/applications/outbox-repository';
import type { EventApplicationRecord, OutboxMessageType } from '@/lib/applications/types';
import { canTransition, type SelectionFilters, type SelectionSettings } from './selection-types';
import { lockEvent, expireInvitations, getSelectionSettings, saveSelectionSettings, hasSelectionEvaluations, listSelectionRows,
  writeEvaluation, writeDecision, categoryUsage, createInvitation, pendingInvitation, resolveInvitation, grantParticipant } from './selection-repository';
import { disabledGithubAdapter, inspectGithub, type GithubReviewAdapter } from './github-adapter';
import { listSelectionOutbox, resetSelectionOutbox } from './selection-outbox';
import { saveGithubCheck } from './github-repository';
import { formatIstanbulDeadline } from './selection-time';
import { findApplicationByEventAndUser } from '@/lib/applications/application-repository';
import { isDemoReadOnly } from '@/lib/demo/read-only.mjs';

function invalid(message: string): never { throw new AppError('VALIDATION_ERROR', message); }
function conflict(message: string): never { throw new AppError('CONFLICT', message); }
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('Geçerli bir nesne gereklidir.');
  return value as Record<string, unknown>;
}
function bounded(value: unknown, max: number, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > max) invalid(label + ' geçersiz.');
  return value;
}
const loneSurrogate = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/;
function hasInvalidText(value: string): boolean {
  return value.includes('\0') || loneSurrogate.test(value);
}
function text(value: unknown, max: number): string {
  if (value == null) return '';
  if (typeof value !== 'string' || value.length > max || hasInvalidText(value)) invalid('Metin geçersiz.');
  return value.trim();
}
function validateSettings(raw: unknown): SelectionSettings {
  const b = object(raw);
  if (!Array.isArray(b.criteria) || b.criteria.length < 1 || b.criteria.length > 20) invalid('Ölçüt listesi geçersiz.');
  const keys = new Set<string>();
  const criteria = b.criteria.map(item => {
    const c = object(item);
    const key = text(c.key, 32), label = text(c.label, 100), weight = bounded(c.weight, 100, 'Ağırlık');
    if (!/^[a-z][a-z0-9_]*$/.test(key) || keys.has(key) || !label) invalid('Ölçüt geçersiz.');
    keys.add(key);
    return { key, label, weight };
  });
  if (!criteria.some(c => c.weight > 0)) invalid('En az bir ölçütün ağırlığı pozitif olmalıdır.');
  const deadline = b.responseDeadline == null || b.responseDeadline === '' ? null : text(b.responseDeadline, 64);
  let responseDeadline: string | null = null;
  if (deadline) {
    const parsed = Date.parse(deadline);
    const iso = Number.isFinite(parsed) ? new Date(parsed).toISOString() : '';
    const utcYear = /^\d{4}-\d{2}-\d{2}T/.test(iso) ? Number(iso.slice(0, 4)) : NaN;
    if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,9})?)?(?:Z|[+-]\d\d:\d\d)$/.test(deadline) ||
      Number(deadline.slice(0, 4)) < 1900 || Number(deadline.slice(0, 4)) > 9999 ||
      !Number.isFinite(utcYear) || utcYear < 1900 || utcYear > 9999)
      invalid('Son yanıt tarihi YYYY-MM-DD biçiminde ve geçerli bir yıl içermelidir.');
    responseDeadline = iso;
  }
  return { criteria, classPriority: bounded(b.classPriority ?? 0, 100, 'Sınıf önceliği'),
    rejectionPriority: bounded(b.rejectionPriority ?? 0, 100, 'Ret önceliği'),
    responseDeadline };
}
async function transaction<T>(eventId: string, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getDatabasePool().connect();
  try {
    await client.query('BEGIN');
    await lockEvent(client, eventId);
    await expireInvitations(client, eventId);
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw toAppError(error, 'INTERNAL', 'Seçim işlemi tamamlanamadı.');
  } finally { client.release(); }
}
async function authorized(principal: AuthenticatedPrincipal, slug: string) {
  return (await authorizeEventAction(principal, slug, 'event:manage_settings')).event;
}
async function lockedApplication(client: PoolClient, eventId: string, id: string) {
  if (!isDatabaseId(id)) invalid('Başvuru kimliği geçersiz.');
  const app = await lockApplicationByIdInEvent(client, eventId, id);
  if (!app) throw new AppError('NOT_FOUND', 'Başvuru bulunamadı.');
  return app;
}
function forbidOwnApplication(principal: AuthenticatedPrincipal, app: EventApplicationRecord) {
  if (app.applicantUserId === principal.userId)
    throw new AppError('FORBIDDEN', 'Kendi başvurunuzda değerlendirme veya karar işlemi yapamazsınız.');
}
async function audit(client: PoolClient, principal: AuthenticatedPrincipal, eventId: string, id: string,
  action: string, metadata: Record<string, unknown> = {}) {
  await insertAuditLog({ actorUserId: principal.userId, action, resourceType: 'event_application',
    resourceId: id, eventId, outcome: 'succeeded', metadata }, client);
}
export async function getSelection(principal: AuthenticatedPrincipal, slug: string, filters: SelectionFilters = {}) {
  const event = await authorized(principal, slug);
  for (const value of [filters.status, filters.category, filters.department, filters.verification, filters.previousRejection, filters.sort])
    if (value && hasInvalidText(value)) invalid('Filtre geçersiz.');
  if (filters.classYear && !/^[0-6]$/.test(filters.classYear)) invalid('Sınıf filtresi geçersiz.');
  const readSelection = async (client?: PoolClient) => {
    const settings = await getSelectionSettings(event.id, client);
    const result = await listSelectionRows(event.id, principal.userId, settings, filters, client);
    const managed = await findManagedEventBySlug(slug, client);
    return { ...result, settings, criteriaLocked: await hasSelectionEvaluations(client, event.id),
      categories: managed?.settings.categories.map(c => c.name) ?? [] };
  };
  return isDemoReadOnly() ? readSelection() : transaction(event.id, readSelection);
}
export async function updateSelectionSettings(principal: AuthenticatedPrincipal, slug: string, raw: unknown) {
  const event = await authorized(principal, slug);
  const settings = validateSettings(raw);
  return transaction(event.id, async client => {
    const current = await getSelectionSettings(event.id, client);
    const keys = new Set(current.criteria.map(c => c.key));
    if (await hasSelectionEvaluations(client, event.id) &&
      (settings.criteria.length !== keys.size || settings.criteria.some(c => !keys.has(c.key))))
      conflict('Değerlendirme başladıktan sonra ölçüt eklenemez veya silinemez.');
    await saveSelectionSettings(client, event.id, settings);
    await audit(client, principal, event.id, event.id, 'selection:settings');
    return settings;
  });
}
export async function evaluateApplication(principal: AuthenticatedPrincipal, slug: string, id: string, raw: unknown) {
  const event = await authorized(principal, slug);
  const b = object(raw);
  return transaction(event.id, async client => {
    const app = await lockedApplication(client, event.id, id);
    forbidOwnApplication(principal, app);
    if (!['submitted','under_review','waitlisted'].includes(app.applicationStatus)) conflict('Bu başvuru değerlendirilemez.');
    if (app.applicationStatus === 'submitted' && (app.emailVerificationStatus !== 'verified' || app.studentStatusVerification !== 'verified'))
      conflict('Puanlama için e-posta ve öğrencilik doğrulanmalıdır.');
    const settings = await getSelectionSettings(event.id, client);
    const input = object(b.scores);
    const scores: Record<string,number> = {};
    for (const c of settings.criteria) scores[c.key] = bounded(input[c.key], 100, c.label);
    const note = text(b.note, 2000);
    await writeEvaluation(client, id, principal.userId, scores, note);
    if (canTransition(app.applicationStatus, 'under_review')) await writeDecision(client,id,principal.userId,'under_review','');
    await audit(client, principal, event.id, id, 'selection:evaluate');
    return { saved: true };
  });
}
// Derive the one-time code from a random invitation ID and the server secret.
// Only its hash is persisted. The owner can retrieve it through an authenticated session.
function invitationCode(id: string): string {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret || secret.length < 32) throw new AppError('INTERNAL', 'Katılım kodu yapılandırılmamış.');
  return createHmac('sha256', secret).update('gamejam:participation:v1:' + id).digest('hex');
}
function hashCode(code: string) { return createHash('sha256').update(code).digest('hex'); }
async function notify(client: PoolClient, app: EventApplicationRecord, eventName: string, type: OutboxMessageType,
  key: string, body: string) {
  await enqueueOutboxEmail({ deduplicationKey: key, eventId: app.eventId, applicationId: app.id,
    recipientEmail: app.universityEmail, mailboxChannel: app.emailMailboxChannel, messageType: type,
    subject: eventName + ' — Seçim sonucu', bodyText: body }, client);
}
export async function decideApplication(principal: AuthenticatedPrincipal, slug: string, id: string, raw: unknown) {
  const event = await authorized(principal, slug);
  const b = object(raw);
  const decision = b.decision;
  if (decision !== 'accepted' && decision !== 'waitlisted' && decision !== 'rejected') invalid('Karar geçersiz.');
  const reason = text(b.reason, 2000);
  return transaction(event.id, client => applyDecision(client,principal,event,slug,id,decision,reason));
}
async function applyDecision(client: PoolClient, principal: AuthenticatedPrincipal,
  event: {id:string;name:string}, slug:string, id:string, decision:'accepted'|'waitlisted'|'rejected', reason:string) {
    const app = await lockedApplication(client,event.id,id);
    forbidOwnApplication(principal, app);
    if (app.applicationStatus === 'submitted' && (decision === 'accepted' || decision === 'waitlisted') &&
      (app.emailVerificationStatus !== 'verified' || app.studentStatusVerification !== 'verified'))
      conflict(decision === 'waitlisted'
        ? 'Yedek listesine almak için e-posta ve öğrencilik doğrulanmalıdır.'
        : 'Kabul için e-posta ve öğrencilik doğrulanmalıdır.');
    if (app.applicationStatus === 'submitted' && (decision === 'accepted' || decision === 'waitlisted'))
      conflict(decision === 'waitlisted' ? 'Yedek kararı için önce adayı puanlayın.' : 'Kabul kararı için önce adayı puanlayın.');
    if (!canTransition(app.applicationStatus, decision)) conflict('Durum geçişi geçersiz.');
    const settings = await getSelectionSettings(event.id, client);
    if (decision === 'accepted') {
      if (app.emailVerificationStatus !== 'verified' || app.studentStatusVerification !== 'verified') conflict('E-posta ve öğrencilik doğrulanmalıdır.');
      if (!settings.responseDeadline) conflict('Son yanıt süresi ayarlanmamış.');
      const valid = await client.query('SELECT $1::timestamptz > clock_timestamp() AS valid', [settings.responseDeadline]);
      if (!valid.rows[0].valid) conflict('Son yanıt süresi geçmiş.');
      const currentEvent = await findManagedEventBySlug(slug, client);
      const capacity = currentEvent?.settings.categories.find(c => c.name === app.category)?.capacity ?? 0;
      const used = (await categoryUsage(client,event.id)).find(c => c.category === app.category)?.used ?? 0;
      if (used >= capacity) conflict('Kategori kontenjanı dolu.');
      const first = await listSelectionRows(event.id,principal.userId,settings,{category:app.category,eligible:true,size:1, ...(app.applicationStatus === 'waitlisted' ? {status:'waitlisted'} : {})},client);
      if (first.rows[0]?.id !== id && !reason) invalid('Sıra dışı seçim için gerekçe gereklidir.');
      const inviteId = randomUUID();
      await createInvitation(client,inviteId,id,event.id,hashCode(invitationCode(inviteId)),settings.responseDeadline);
    }
    await writeDecision(client,id,principal.userId,decision,reason);
    const type = decision === 'accepted' ? (app.applicationStatus === 'waitlisted' ? 'waitlist_invited' : 'selection_accepted')
      : decision === 'waitlisted' ? 'selection_waitlisted' : 'selection_rejected';
    const body = decision === 'accepted'
      ? event.name + ' için davet edildiniz. Oturumunuzla /events/' + slug + '/participation adresinden yanıtlayın. Son tarih: ' + formatIstanbulDeadline(settings.responseDeadline!)
      : decision === 'waitlisted' ? event.name + ' için yedek listesine alındınız.' : event.name + ' başvurunuz kabul edilmedi.';
    await notify(client,app,event.name,type,'selection:' + id + ':' + decision + ':' + randomUUID(),body);
    await audit(client,principal,event.id,id,'selection:decision',{ decision, manual: !!reason });
    return { decision };
}
export async function inviteNextWaitlisted(principal: AuthenticatedPrincipal, slug: string, category: unknown) {
  const event=await authorized(principal,slug);
  const name=text(category,120);
  if(!name) invalid('Kategori gereklidir.');
  return transaction(event.id,async client=>{
    const settings=await getSelectionSettings(event.id,client);
    const first=await listSelectionRows(event.id,principal.userId,settings,
      {category:name,status:'waitlisted',eligible:true,size:1},client);
    if(!first.rows[0]) conflict('Doğrulanmış yedek bulunamadı.');
    return applyDecision(client,principal,event,slug,first.rows[0].id,'accepted','');
  });
}

export async function getParticipationEvent(principal: AuthenticatedPrincipal | null, slug: string) {
  const event = await findManagedEventBySlug(slug);
  const visible = event && ['published','archived'].includes(event.status) && event.settings.visibility.public;
  if (!event || (!visible && (!principal || !(await findApplicationByEventAndUser(event.id,principal.userId)))))
    throw new AppError('NOT_FOUND','Etkinlik bulunamadı.');
  return event;
}
export async function getOwnInvitation(principal: AuthenticatedPrincipal, slug: string) {
  const event = await getParticipationEvent(principal, slug);
  if (isDemoReadOnly()) {
    const invite = await pendingInvitation(undefined, event.id, principal.userId, true);
    if (!invite) return null;
    if (Date.parse(invite.expiresAt) <= Date.now()) return { code: '', expiresAt: invite.expiresAt, expired: true };
    return { code: invitationCode(invite.id), expiresAt: invite.expiresAt, expired: false };
  }
  return transaction(event.id, async client => {
    const invite = await pendingInvitation(client,event.id,principal.userId);
    return invite ? { code: invitationCode(invite.id), expiresAt: invite.expiresAt } : null;
  });
}
export async function respondToInvitation(principal: AuthenticatedPrincipal, slug: string, raw: unknown) {
  const event = await getParticipationEvent(principal, slug);
  const b = object(raw);
  if (typeof b.code !== 'string' || !/^[a-f0-9]{64}$/.test(b.code)) invalid('Katılım kodu geçersiz.');
  if (b.decision !== 'confirm' && b.decision !== 'decline') invalid('Yanıt geçersiz.');
  const code = b.code, decision = b.decision;
  return transaction(event.id, async client => {
    const invite = await pendingInvitation(client,event.id,principal.userId);
    if (!invite || !timingSafeEqual(Buffer.from(hashCode(code),'hex'),Buffer.from(invite.tokenHash,'hex'))) {
      throw new AppError('INVALID_TOKEN','Katılım kodu geçersiz veya süresi dolmuş.');
    }
    const app = await lockedApplication(client,event.id,invite.applicationId);
    if (app.applicationStatus !== 'accepted') conflict('Davet artık geçerli değil.');
    if (decision === 'confirm' && (app.emailVerificationStatus !== 'verified' || app.studentStatusVerification !== 'verified'))
      conflict('Doğrulamalar geçerli olmalıdır.');
    if (!(await resolveInvitation(client,invite.id,decision === 'confirm' ? 'confirmed' : 'declined')))
      throw new AppError('INVALID_TOKEN','Katılım kodunun süresi dolmuş.');
    if (decision === 'confirm') await grantParticipant(client,event.id,principal.userId);
    else {
      if (!canTransition(app.applicationStatus,'withdrawn')) conflict('Durum geçişi geçersiz.');
      await writeDecision(client,app.id,principal.userId,'withdrawn','');
    }
    await audit(client,principal,event.id,app.id,'participation:' + decision);
    return { status: decision === 'confirm' ? 'confirmed' : 'declined' };
  });
}
export async function getSelectionDocuments(principal: AuthenticatedPrincipal, slug: string, id: string) {
  const event = await authorized(principal,slug);
  if (!isDatabaseId(id)) invalid('Başvuru kimliği geçersiz.');
  const docs = await listActiveDocumentsForApplication(id);
  return docs.filter(d => d.eventId === event.id).map(toPublicDocumentMetadata);
}
export async function checkApplicationGithub(principal: AuthenticatedPrincipal, slug: string, id: string,
  adapter: GithubReviewAdapter = disabledGithubAdapter) {
  const event = await authorized(principal,slug);
  // Release all locks before invoking the adapter.
  const app = await transaction(event.id, async client => {
    const application = await lockedApplication(client,event.id,id);
    forbidOwnApplication(principal, application);
    return application;
  });
  const result = await inspectGithub(adapter,app.githubUrl);
  await transaction(event.id, async client => {
    forbidOwnApplication(principal, await lockedApplication(client,event.id,id));
    await saveGithubCheck(client,id,result.status);
    await audit(client,principal,event.id,id,'selection:github_check',{ status: result.status });
  });
  return result;
}

export async function getSelectionOutbox(principal: AuthenticatedPrincipal, slug: string) {
  const event = await authorized(principal,slug);
  return listSelectionOutbox(event.id);
}
export async function retrySelectionOutbox(principal: AuthenticatedPrincipal, slug: string, id: string) {
  const event = await authorized(principal,slug);
  if (!isDatabaseId(id)) invalid('İleti kimliği geçersiz.');
  return transaction(event.id, async client => {
    if (!(await resetSelectionOutbox(client,event.id,id))) conflict('İleti yeniden denenemez.');
    await audit(client,principal,event.id,id,'selection:retry_outbox');
    return { queued: true };
  });
}

export function csvCell(value: string | number) {
  const s=String(value);
  const chars=[...s];
  const isFormula=(ch:string)=>ch==='='||ch==='+'||ch==='-'||ch==='@';
  for(let i=0;i<chars.length;i++) {
    if(i>0 && ![',',';','\r','\n'].includes(chars[i-1])) continue;
    let j=i;
    while(j<chars.length && /[\s\u0000-\u001f\u007f-\u009f"]/.test(chars[j])) j++;
    if(j<chars.length && isFormula(chars[j])) { chars.splice(j,0,"'"); i=j; }
  }
  return '"' + chars.join('').replaceAll('"','""') + '"';
}
export async function exportSelectionCsv(principal: AuthenticatedPrincipal, slug: string) {
  const event=await authorized(principal,slug);
  const exportRows = async (client?: PoolClient) => {
    const settings=await getSelectionSettings(event.id,client);
    const lines=[['Kimlik','Ad','Kategori','Durum','Toplam']];
    for (const status of ['accepted','waitlisted']) {
      for(let page=1;;page++) {
        const result=await listSelectionRows(event.id,principal.userId,settings,{status,page,size:100},client);
        for(const row of result.rows) lines.push([row.id,row.fullName,row.category,status,row.total === null ? '' : String(row.total)]);
        if(page*100>=result.count) break;
      }
    }
    return '\uFEFF'+lines.map(row=>row.map(csvCell).join(';')).join('\r\n');
  };
  return isDemoReadOnly() ? exportRows() : transaction(event.id,exportRows);
}
