import { getDatabasePool } from '@/lib/db/pool';
import { insertAuditLog } from '@/lib/auth/auth-repository';
import type { AuthenticatedPrincipal } from '@/lib/auth/roles';
import { AppError, toAppError } from '@/lib/errors/app-error';
import { isDatabaseId } from '@/lib/applications/validation';
import { findTrainingEventAccess } from '@/lib/training/training-repository';

type Access = { id: string; slug: string; name: string; roleCode: string };

function requireDatabaseId(value: unknown, label: string): string {
  if (!isDatabaseId(value)) throw new AppError('VALIDATION_ERROR', `${label} kimliği geçersiz.`);
  return value;
}

function assertNoNul(value: string, label: string): void {
  if (value.includes('\0')) throw new AppError('VALIDATION_ERROR', `${label} geçersiz karakter içeriyor.`);
}

async function eventAccess(principal: AuthenticatedPrincipal, slug: string): Promise<Access> {
  if (typeof slug !== 'string') throw new AppError('VALIDATION_ERROR', 'Etkinlik adresi geçersiz.');
  assertNoNul(slug, 'Etkinlik adresi');
  const event=await findTrainingEventAccess(slug,principal.userId);
  if(!event?.roleCode||!['organizer','instructor','assistant'].includes(event.roleCode))throw new AppError('NOT_FOUND','Etkinlik veya hakediş alanı bulunamadı.');
  if(event.status==='draft'&&event.roleCode!=='organizer')throw new AppError('NOT_FOUND','Etkinlik veya hakediş alanı bulunamadı.');
  return {id:event.id,slug:event.slug,name:event.name,roleCode:event.roleCode};
}
function organizer(a:Access){if(a.roleCode!=='organizer')throw new AppError('FORBIDDEN','Bu işlem için organizatör yetkisi gerekir.');}
function parseMinutes(value:unknown){if(typeof value!=='number'||!Number.isInteger(value)||value<1||value>1440)throw new AppError('VALIDATION_ERROR','Gerçekleşen süre 1 ile 1440 dakika arasında olmalıdır.');return value;}
function text(value:unknown,max:number,label:string,required=false){if(typeof value!=='string')throw new AppError('VALIDATION_ERROR',`${label} geçersiz.`);assertNoNul(value,label);const v=value.trim();if(required&&!v)throw new AppError('VALIDATION_ERROR',`${label} gereklidir.`);if(v.length>max)throw new AppError('VALIDATION_ERROR',`${label} çok uzun.`);return v;}
async function withEventLock<T>(eventId:string,work:(client:import('pg').PoolClient)=>Promise<T>):Promise<T>{
 const pool=getDatabasePool(),client=await pool.connect();try{await client.query('BEGIN');await client.query('SELECT id FROM events WHERE id=$1::bigint FOR UPDATE',[eventId]);const result=await work(client);await client.query('COMMIT');return result;}catch(error){await client.query('ROLLBACK');if(error instanceof AppError)throw error;throw toAppError(error,'INTERNAL','Hakediş işlemi tamamlanamadı.');}finally{client.release();}
}

export async function getPayoutDashboard(principal:AuthenticatedPrincipal,slug:string){
 const a=await eventAccess(principal,slug);const pool=getDatabasePool();
 const result=await pool.query(
  `SELECT p.id::text,p.training_id::text AS "trainingId",t.title,t.status AS "trainingStatus",t.starts_at::text AS "startsAt",p.staff_user_id AS "staffUserId",u.name AS "staffName",p.role_code AS "roleCode",p.planned_minutes AS "plannedMinutes",p.actual_minutes AS "actualMinutes",p.hourly_rate_cents AS "hourlyRateCents",p.amount_cents::text AS "amountCents",p.status,p.explanation,p.approved_at::text AS "approvedAt",p.paid_at::text AS "paidAt",
    COALESCE((SELECT json_agg(json_build_object('beforeMinutes',h.before_minutes,'afterMinutes',h.after_minutes,'beforeAmountCents',h.before_amount_cents,'afterAmountCents',h.after_amount_cents,'reason',h.change_reason,'changedAt',h.changed_at,'actor',au.name) ORDER BY h.changed_at) FROM instructor_payout_history h JOIN "user" au ON au.id=h.actor_user_id WHERE h.payout_id=p.id),'[]'::json) AS history
   FROM instructor_payouts p JOIN training_sessions t ON t.id=p.training_id JOIN "user" u ON u.id=p.staff_user_id
   WHERE p.event_id=$1::bigint AND ($2::boolean OR p.staff_user_id=$3) ORDER BY t.starts_at,u.name`,[a.id,a.roleCode==='organizer',principal.userId]);
 let rates:Array<Record<string,unknown>>=[];
 let personTotals:Array<Record<string,unknown>>=[];
 if(a.roleCode==='organizer'){
  const rateRows=await pool.query(`SELECT r.id::text,r.user_id AS "userId",u.name AS "userName",r.training_id::text AS "trainingId",t.title AS "trainingTitle",r.role_code AS "roleCode",r.hourly_rate_cents AS "hourlyRateCents" FROM training_rates r LEFT JOIN "user" u ON u.id=r.user_id LEFT JOIN training_sessions t ON t.id=r.training_id WHERE r.event_id=$1::bigint ORDER BY r.user_id NULLS LAST,r.training_id NULLS LAST,r.role_code`,[a.id]);rates=rateRows.rows;
  const totals=await pool.query(`SELECT p.staff_user_id AS "staffUserId",u.name AS "staffName",sum(p.amount_cents)::text AS "totalCents" FROM instructor_payouts p JOIN "user" u ON u.id=p.staff_user_id WHERE p.event_id=$1::bigint AND p.status IN ('approved','paid') GROUP BY p.staff_user_id,u.name ORDER BY u.name`,[a.id]);personTotals=totals.rows;
 }
 const total=(result.rows as Array<{amountCents:string|null;status:string}>).reduce((sum,row)=>sum+(row.status==='pending'?0:Number(row.amountCents??0)),0);
 return {event:{id:a.id,slug:a.slug,name:a.name},role:a.roleCode,currentUserId:principal.userId,payouts:result.rows,rates,personTotals,approvedCostCents:a.roleCode==='organizer'?total:null};
}

export async function setTrainingRate(principal:AuthenticatedPrincipal,slug:string,input:Record<string,unknown>){
 const a=await eventAccess(principal,slug);organizer(a);
 const userId=input.userId===null||input.userId===undefined||input.userId===''?null:text(input.userId,120,'Kişi',true);
 const trainingId=input.trainingId===null||input.trainingId===undefined||input.trainingId===''?null:requireDatabaseId(input.trainingId,'Eğitim');
 const roleCode=input.roleCode===null||input.roleCode===undefined||input.roleCode===''?null:input.roleCode;
 if(roleCode!==null&&roleCode!=='instructor'&&roleCode!=='assistant')throw new AppError('VALIDATION_ERROR','Görev türü geçersiz.');
 if(typeof input.hourlyRateCents!=='number'||!Number.isSafeInteger(input.hourlyRateCents)||input.hourlyRateCents<0||input.hourlyRateCents>100000000)throw new AppError('VALIDATION_ERROR','Saatlik ücret kuruş olarak negatif olmayan tam sayı olmalıdır.');
 const centsInput=input.hourlyRateCents;
 if(userId&&trainingId&&roleCode)throw new AppError('VALIDATION_ERROR','Kişi ve eğitim tarifesinde görev türü boş bırakılmalıdır.');
 if(userId&&!trainingId&&roleCode)throw new AppError('VALIDATION_ERROR','Kişi tarifesinde görev türü boş bırakılmalıdır.');
 if(!userId&&trainingId&&!roleCode)throw new AppError('VALIDATION_ERROR','Eğitime özel tarife eğitmen veya yardımcı türü ister.');
 if(!userId&&!trainingId&&!roleCode)throw new AppError('VALIDATION_ERROR','Tarife kapsamı seçilmelidir.');
 if(userId&&userId===principal.userId)throw new AppError('FORBIDDEN','Kendiniz için kişisel tarife belirleyemez veya değiştiremezsiniz.');
 const scope=userId&&trainingId?'person_training':userId?'person':trainingId?'training_role':'role';
 return withEventLock(a.id,async client=>{
  if(trainingId){const t=await client.query(`SELECT 1 FROM training_sessions WHERE event_id=$1::bigint AND id=$2::bigint`,[a.id,trainingId]);if(!t.rowCount)throw new AppError('NOT_FOUND','Eğitim bulunamadı.');}
  if(userId){const m=await client.query(`SELECT 1 FROM event_memberships WHERE event_id=$1::bigint AND user_id=$2 AND role_code IN ('instructor','assistant') AND status='active'`,[a.id,userId]);if(!m.rowCount)throw new AppError('VALIDATION_ERROR','Tarife kişisi etkin eğitmen veya yardımcı değildir.');}
  const previous=await client.query<{id:string;hourly_rate_cents:number}>(
   `SELECT id::text,hourly_rate_cents FROM training_rates
    WHERE event_id=$1::bigint AND user_id IS NOT DISTINCT FROM $2 AND training_id IS NOT DISTINCT FROM $3::bigint AND role_code IS NOT DISTINCT FROM $4
    FOR UPDATE`,
   [a.id,userId,trainingId,roleCode],
  );
  const oldHourlyRateCents=previous.rows[0]?Number(previous.rows[0].hourly_rate_cents):null;
  const row=await client.query(`INSERT INTO training_rates(event_id,user_id,training_id,role_code,hourly_rate_cents) VALUES($1::bigint,$2,$3::bigint,$4,$5) ON CONFLICT(event_id,user_id,training_id,role_code) DO UPDATE SET hourly_rate_cents=EXCLUDED.hourly_rate_cents RETURNING id::text`,[a.id,userId,trainingId,roleCode,centsInput]);
  await insertAuditLog({
   actorUserId:principal.userId,
   action:'payout:rate_set',
   resourceType:'training_rate',
   resourceId:row.rows[0].id,
   eventId:a.id,
   outcome:'succeeded',
   metadata:{scope,userId,trainingId,roleCode,oldHourlyRateCents,newHourlyRateCents:centsInput},
  },client);
  return {id:row.rows[0].id};
 });
}

async function resolveRate(client:import('pg').PoolClient,eventId:string,trainingId:string,userId:string,roleCode:string){
 const result=await client.query<{hourly_rate_cents:number}>(
  `SELECT hourly_rate_cents FROM training_rates WHERE event_id=$1::bigint AND
   ((user_id=$3 AND training_id=$2::bigint AND role_code IS NULL) OR
    (user_id=$3 AND training_id IS NULL AND role_code IS NULL) OR
    (user_id IS NULL AND training_id=$2::bigint AND role_code=$4) OR
    (user_id IS NULL AND training_id IS NULL AND role_code=$4))
   ORDER BY CASE WHEN user_id=$3 AND training_id=$2::bigint THEN 1 WHEN user_id=$3 THEN 2 WHEN training_id=$2::bigint THEN 3 ELSE 4 END LIMIT 1`,[eventId,trainingId,userId,roleCode]);
 if(!result.rowCount)throw new AppError('VALIDATION_ERROR','Onay için geçerli saatlik tarife tanımlanmalıdır.');return Number(result.rows[0].hourly_rate_cents);
}

export async function approvePayout(principal:AuthenticatedPrincipal,slug:string,payoutId:string,input:Record<string,unknown>){
 const a=await eventAccess(principal,slug);organizer(a);
 const validPayoutId=requireDatabaseId(payoutId,'Hakediş');
 const actual=parseMinutes(input.actualMinutes),explanation=text(input.explanation??'',1000,'Açıklama');
 return withEventLock(a.id,async client=>{
  const row=await client.query(
   `SELECT p.id::text,p.training_id::text,p.staff_user_id,p.role_code,p.status,t.status AS training_status
    FROM instructor_payouts p JOIN training_sessions t ON t.id=p.training_id
    WHERE p.event_id=$1::bigint AND p.id=$2::bigint FOR UPDATE OF t, p`,
   [a.id,validPayoutId],
  );
  if(!row.rowCount)throw new AppError('NOT_FOUND','Hakediş bulunamadı.');const p=row.rows[0];
  if(p.staff_user_id===principal.userId)throw new AppError('FORBIDDEN','Kendi hakedişinizi onaylayamazsınız.');
  if(p.status!=='pending')throw new AppError('CONFLICT','Yalnız bekleyen hakediş onaylanabilir.');
  if(p.training_status==='cancelled')throw new AppError('CONFLICT','İptal edilmiş eğitimin bekleyen hakedişi onaylanamaz.');
  const rate=await resolveRate(client,a.id,p.training_id,p.staff_user_id,p.role_code);const amount=Math.round(actual*rate/60);
  await client.query(`UPDATE instructor_payouts SET actual_minutes=$2,hourly_rate_cents=$3,amount_cents=$4,status='approved',explanation=$5,approved_by=$6,approved_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=$1::bigint`,[validPayoutId,actual,rate,amount,explanation,principal.userId]);
  await insertAuditLog({actorUserId:principal.userId,action:'payout:approve',resourceType:'instructor_payout',resourceId:validPayoutId,eventId:a.id,outcome:'succeeded',metadata:{actualMinutes:actual,amountCents:amount}},client);
  return {id:validPayoutId,status:'approved',amountCents:amount};
 });
}

export async function updatePendingPayoutDuration(principal:AuthenticatedPrincipal,slug:string,payoutId:string,input:Record<string,unknown>){
 const a=await eventAccess(principal,slug);organizer(a);
 const validPayoutId=requireDatabaseId(payoutId,'Hakediş');
 const actual=parseMinutes(input.actualMinutes),explanation=text(input.explanation??'',1000,'Açıklama');
 return withEventLock(a.id,async client=>{
  const row=await client.query(
   `SELECT p.staff_user_id,p.status,t.status AS training_status
    FROM instructor_payouts p JOIN training_sessions t ON t.id=p.training_id
    WHERE p.event_id=$1::bigint AND p.id=$2::bigint FOR UPDATE OF t, p`,
   [a.id,validPayoutId],
  );
  if(!row.rowCount)throw new AppError('NOT_FOUND','Hakediş bulunamadı.');if(row.rows[0].staff_user_id===principal.userId)throw new AppError('FORBIDDEN','Kendi hakedişinizi düzeltemezsiniz.');
  if(row.rows[0].status!=='pending')throw new AppError('CONFLICT','Yalnız bekleyen hakedişin süresi düzenlenebilir.');
  if(row.rows[0].training_status==='cancelled')throw new AppError('CONFLICT','İptal edilmiş eğitimin bekleyen hakedişi düzenlenemez.');
  await client.query(`UPDATE instructor_payouts SET actual_minutes=$2,explanation=$3,updated_at=CURRENT_TIMESTAMP WHERE id=$1::bigint`,[validPayoutId,actual,explanation]);return {id:validPayoutId};
 });
}

export async function correctApprovedPayout(principal:AuthenticatedPrincipal,slug:string,payoutId:string,input:Record<string,unknown>){
 const a=await eventAccess(principal,slug);organizer(a);
 const validPayoutId=requireDatabaseId(payoutId,'Hakediş');
 const actual=parseMinutes(input.actualMinutes),reason=text(input.reason,1000,'Düzeltme gerekçesi',true);
 return withEventLock(a.id,async client=>{
  const row=await client.query(`SELECT staff_user_id,status,actual_minutes,amount_cents,hourly_rate_cents FROM instructor_payouts WHERE event_id=$1::bigint AND id=$2::bigint FOR UPDATE`,[a.id,validPayoutId]);
  if(!row.rowCount)throw new AppError('NOT_FOUND','Hakediş bulunamadı.');const p=row.rows[0];
  if(p.staff_user_id===principal.userId)throw new AppError('FORBIDDEN','Kendi hakedişinizi düzeltemezsiniz.');
  if(p.status==='paid')throw new AppError('CONFLICT','Ödenmiş hakediş düzeltilemez.');if(p.status!=='approved')throw new AppError('CONFLICT','Düzeltme yalnız onaylı hakedişte yapılabilir.');
  const oldMinutes=Number(p.actual_minutes),oldAmount=Number(p.amount_cents),nextAmount=Math.round(actual*Number(p.hourly_rate_cents)/60);
  await client.query(`INSERT INTO instructor_payout_history(payout_id,before_minutes,after_minutes,before_amount_cents,after_amount_cents,actor_user_id,change_reason) VALUES($1::bigint,$2,$3,$4,$5,$6,$7)`,[validPayoutId,oldMinutes,actual,oldAmount,nextAmount,principal.userId,reason]);
  await client.query(`UPDATE instructor_payouts SET actual_minutes=$2,amount_cents=$3,updated_at=CURRENT_TIMESTAMP WHERE id=$1::bigint`,[validPayoutId,actual,nextAmount]);
  await insertAuditLog({actorUserId:principal.userId,action:'payout:correct_approved_duration',resourceType:'instructor_payout',resourceId:validPayoutId,eventId:a.id,outcome:'succeeded',metadata:{beforeMinutes:oldMinutes,afterMinutes:actual,beforeAmountCents:oldAmount,afterAmountCents:nextAmount,reason}},client);
  return {id:validPayoutId,amountCents:nextAmount};
 });
}

export async function markPayoutPaid(principal:AuthenticatedPrincipal,slug:string,payoutId:string,explanationInput:unknown){
 const a=await eventAccess(principal,slug);organizer(a);
 const validPayoutId=requireDatabaseId(payoutId,'Hakediş');
 const explanation=text(explanationInput??'',1000,'Ödeme açıklaması');
 return withEventLock(a.id,async client=>{
  const row=await client.query(`SELECT staff_user_id,status FROM instructor_payouts WHERE event_id=$1::bigint AND id=$2::bigint FOR UPDATE`,[a.id,validPayoutId]);
  if(!row.rowCount)throw new AppError('NOT_FOUND','Hakediş bulunamadı.');if(row.rows[0].staff_user_id===principal.userId)throw new AppError('FORBIDDEN','Kendi hakedişinizi ödenmiş yapamazsınız.');
  if(row.rows[0].status!=='approved')throw new AppError('CONFLICT','Yalnız onaylı hakediş ödenmiş olarak işaretlenebilir.');
  await client.query(`UPDATE instructor_payouts SET status='paid',paid_by=$2,paid_at=CURRENT_TIMESTAMP,explanation=CASE WHEN $3='' THEN explanation ELSE $3 END,updated_at=CURRENT_TIMESTAMP WHERE id=$1::bigint`,[validPayoutId,principal.userId,explanation]);return {id:validPayoutId,status:'paid'};
 });
}

function csvCell(value:unknown){let cell=String(value??'');if(/^[\s\u0000-\u001f]*[=+\-@]/.test(cell))cell="'"+cell;return '"'+cell.replaceAll('"','""')+'"';}
export async function exportPayoutCsv(principal:AuthenticatedPrincipal,slug:string){
 const a=await eventAccess(principal,slug);organizer(a);
 const result=await getDatabasePool().query(`SELECT t.title,u.name,p.role_code,p.planned_minutes,p.actual_minutes,p.hourly_rate_cents,p.amount_cents,p.status,p.approved_at,p.paid_at,p.explanation FROM instructor_payouts p JOIN training_sessions t ON t.id=p.training_id JOIN "user" u ON u.id=p.staff_user_id WHERE p.event_id=$1::bigint ORDER BY t.starts_at,u.name`,[a.id]);
 const header=['Eğitim','Görevli','Görev','Planlanan dakika','Gerçekleşen dakika','Saatlik tarife (kuruş)','Hakediş (kuruş)','Durum','Onay tarihi','Ödeme tarihi','Açıklama'];
 const rows=[header,...result.rows.map(r=>[r.title,r.name,r.role_code,r.planned_minutes,r.actual_minutes,r.hourly_rate_cents,r.amount_cents,r.status,r.approved_at,r.paid_at,r.explanation])];
 return '\uFEFF'+rows.map(row=>row.map(csvCell).join(';')).join('\r\n');
}
