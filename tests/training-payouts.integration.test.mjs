import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { mkdir, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';

const root=fileURLToPath(new URL('../',import.meta.url));
const storageRoot=process.env.PRIVATE_DOCUMENT_STORAGE_DIR;
assert.ok(storageRoot,'PRIVATE_DOCUMENT_STORAGE_DIR must point outside the repository');
const storageDir=join(storageRoot,'training-payouts');
process.env.PRIVATE_DOCUMENT_STORAGE_DIR=storageDir;
process.env.DOCUMENT_SCANNER_ADAPTER='synthetic_dev';
process.env.NODE_ENV='test';

function loadServices(){
 const require=createRequire(import.meta.url),Module=require('node:module'),swc=require('next/dist/build/swc');
 const originalResolve=Module._resolveFilename,previous=Module._extensions['.ts'];
 try{
  Module._resolveFilename=function(specifier,...args){return originalResolve.call(this,specifier.startsWith('@/')?join(root,'src',specifier.slice(2)):specifier,...args);};
  Module._extensions['.ts']=(module,filename)=>{const {code}=swc.transformSync(readFileSync(filename,'utf8'),{jsc:{parser:{syntax:'typescript'},target:'es2022'},module:{type:'commonjs'}});module._compile(code,filename);};
  return {
   training:require(join(root,'src/lib/training/training-service.ts')),
   payouts:require(join(root,'src/lib/payouts/payout-service.ts')),
   outbox:require(join(root,'src/lib/applications/outbox-service.ts')),
   toJsonErrorResponse:require(join(root,'src/lib/errors/http-error.ts')).toJsonErrorResponse,
   getDatabasePool:require(join(root,'src/lib/db/pool.ts')).getDatabasePool,
  };
 }finally{Module._resolveFilename=originalResolve;if(previous)Module._extensions['.ts']=previous;else delete Module._extensions['.ts'];}
}

test('G02/G03 integration: attendance, training materials and payout invariants',async t=>{
 const connectionString=process.env.DATABASE_URL;assert.ok(connectionString);
 const url=new URL(connectionString);assert.equal(url.hostname,'127.0.0.1');assert.equal(url.pathname,'/gamejam_g03_integration');
 await mkdir(storageDir,{recursive:true});assert.deepEqual(await readdir(storageDir),[],'private document directory must be empty before integration tests');
 const pool=new Pool({connectionString,max:6}),services=loadServices(),run=Date.now().toString(36),slug=`training-g03-${run}`,otherSlug=`training-other-${run}`;
 const userIds=[];let eventId,otherEventId,regEventId;
 async function addUser(label){const id=`${label}-${run}`,email=`${label}.${run}@synthetic.test`;userIds.push(id);await pool.query(`INSERT INTO "user"("id","name","email","emailVerified") VALUES($1,$2,$3,true)`,[id,`Synthetic ${label}`,email]);await pool.query(`INSERT INTO user_profiles(user_id,display_name,account_status) VALUES($1,$2,'active')`,[id,`Synthetic ${label}`]);return {id,userId:id,email,name:`Synthetic ${label}`,displayName:`Synthetic ${label}`,accountStatus:'active',sessionId:`session-${id}`,globalRoles:[],eventMemberships:[]};}
 async function membership(event,user,role){await pool.query(`INSERT INTO event_memberships(event_id,user_id,role_code) VALUES($1::bigint,$2,$3)`,[event,user.id,role]);}
 async function createSession(actor,title,staff=[]){const result=await services.training.createTraining(actor,slug,{title,description:'Sentetik eğitim',startsAtLocal:'2026-10-17T10:30',location:'Salon A',plannedMinutes:60,staff});return result.id;}
 async function countAttendance(training,user){const result=await pool.query(`SELECT count(*)::int AS n FROM training_attendance WHERE training_id=$1::bigint AND user_id=$2`,[training,user.id]);return result.rows[0].n;}
 async function assertHttpStatus(fn,expectedStatus,pattern){
  let caught=null;
  try{await fn();}catch(error){caught=error;}
  assert.ok(caught,`expected rejection with status ${expectedStatus}`);
  const response=services.toJsonErrorResponse(caught);
  const body=await response.json();
  assert.equal(response.status,expectedStatus,`expected HTTP ${expectedStatus}, got ${response.status} (${body.error?.message})`);
  if(pattern)assert.match(String(body.error?.message??''),pattern);
  return body;
 }
 const organizer=await addUser('organizer'),participant=await addUser('participant'),instructorA=await addUser('instructor-a'),instructorB=await addUser('instructor-b');
 const regSlug=`training-reg-${run}`;
 const seeded=await pool.query(`SELECT id::text,settings FROM events WHERE slug='yerel-game-jam-yayinlandi'`);assert.ok(seeded.rowCount);
 for(const [nextSlug,nextName] of [[slug,`Synthetic training ${run}`],[otherSlug,`Synthetic other ${run}`],[regSlug,`Synthetic regression ${run}`]]){
  const row=await pool.query(`INSERT INTO events(slug,name,event_year,description,event_date,status,settings) VALUES($1,$2,2026,'Synthetic integration event','2026-10-17','published',$3) RETURNING id::text`,[nextSlug,nextName,seeded.rows[0].settings]);
  if(nextSlug===slug)eventId=row.rows[0].id;else if(nextSlug===otherSlug)otherEventId=row.rows[0].id;else regEventId=row.rows[0].id;
 }
 await membership(eventId,organizer,'organizer');await membership(eventId,participant,'participant');await membership(eventId,instructorA,'instructor');await membership(eventId,instructorB,'instructor');
 await t.after(async()=>{const eventIds=[eventId,otherEventId,regEventId].filter(Boolean);await pool.query(`DELETE FROM synthetic_local_mailbox_messages WHERE outbox_id IN (SELECT id FROM email_outbox WHERE event_id=ANY($1::bigint[]))`,[eventIds]);await pool.query(`DELETE FROM email_outbox WHERE event_id=ANY($1::bigint[])`,[eventIds]);await pool.query(`DELETE FROM training_sessions WHERE event_id=ANY($1::bigint[])`,[eventIds]);await pool.query(`DELETE FROM training_rates WHERE event_id=ANY($1::bigint[])`,[eventIds]);await pool.query(`DELETE FROM event_training_settings WHERE event_id=ANY($1::bigint[])`,[eventIds]);await pool.query(`DELETE FROM audit_logs WHERE event_id=ANY($1::bigint[]) OR actor_user_id=ANY($2::text[])`,[eventIds,userIds]);await pool.query(`DELETE FROM "user" WHERE id=ANY($1::text[])`,[userIds]);await pool.end();await services.getDatabasePool().end();await rm(storageRoot,{recursive:true,force:true});});

 await t.test('AC-08: süresi biten QR kayıt oluşturmaz ve nedeni döndürür',async()=>{
  const id=await createSession(organizer,'QR süresi kontrolü');const issued=await services.training.issueAttendanceQr(organizer,slug,id,300);
  await pool.query(`UPDATE training_qr_codes SET expires_at=CURRENT_TIMESTAMP-INTERVAL '1 second' WHERE training_id=$1::bigint`,[id]);
  await assert.rejects(()=>services.training.submitAttendanceQr(participant,slug,id,issued.code),/süresi dolmuştur/);
  assert.equal(await countAttendance(id,participant),0);
 });

 await t.test('AC-09: eşzamanlı ikinci QR yoklaması tek kayıt bırakır',async()=>{
  const id=await createSession(organizer,'QR tekillik kontrolü');const issued=await services.training.issueAttendanceQr(organizer,slug,id,300);
  const outcomes=await Promise.allSettled([services.training.submitAttendanceQr(participant,slug,id,issued.code),services.training.submitAttendanceQr(participant,slug,id,issued.code)]);
  assert.equal(outcomes.filter(x=>x.status==='fulfilled').length,1);assert.equal(outcomes.filter(x=>x.status==='rejected').length,1);assert.equal(await countAttendance(id,participant),1);
 });

 await t.test('roller ve etkinlikler arası ret: aday/katılımcı yönetemez, üyelik olmayan etkinlik görünmez',async()=>{
  await assert.rejects(()=>services.training.getTrainingDashboard(participant,otherSlug),/bulunamadı/);
  await assert.rejects(()=>services.training.createTraining(participant,slug,{title:'Yetkisiz',startsAtLocal:'2026-10-17T10:30',location:'A',plannedMinutes:60,staff:[]}),/organizatör/);
  const id=await createSession(organizer,'Görevli kontrolü',[{userId:instructorA.id,roleCode:'instructor'}]);
  await assert.rejects(()=>services.training.recordManualAttendance(instructorB,slug,id,{userId:participant.id,status:'present'}),/görevlisi/);
  await assert.rejects(()=>services.payouts.getPayoutDashboard(participant,slug),/bulunamadı/);
 });

 await t.test('devam oranı mazeretliyi, işaretlenmemiş ve iptal edilmiş eğitimi paydadan çıkarır',async()=>{
  const late=await createSession(organizer,'Oran geç katılım');await services.training.recordManualAttendance(organizer,slug,late,{userId:participant.id,status:'late'});
  const absent=await createSession(organizer,'Oran yok');await services.training.recordManualAttendance(organizer,slug,absent,{userId:participant.id,status:'absent'});
  const excused=await createSession(organizer,'Oran mazeret');await services.training.recordManualAttendance(organizer,slug,excused,{userId:participant.id,status:'excused',reason:'Sentetik mazeret'});
  const cancelled=await createSession(organizer,'Oran iptal');await services.training.recordManualAttendance(organizer,slug,cancelled,{userId:participant.id,status:'present'});await services.training.cancelTraining(organizer,slug,cancelled);
  const summary=await services.training.getAttendanceSummary(participant,slug);assert.equal(summary.attended,2);assert.equal(summary.denominator,3);assert.equal(summary.rate,66.67);
  await services.training.setAttendanceThreshold(organizer,slug,70);const refreshed=await services.training.getAttendanceSummary(participant,slug);assert.equal(refreshed.belowThreshold,true);
 });

 let payoutId,staffTraining;
 await t.test('AC-16: onay anındaki öncelikli tarife/tutar kopyalanır; eşzamanlı onay tek sonuç verir',async()=>{
  staffTraining=await createSession(organizer,'Tarife önceliği',[{userId:instructorA.id,roleCode:'instructor'},{userId:instructorB.id,roleCode:'instructor'}]);
  await services.payouts.setTrainingRate(organizer,slug,{roleCode:'instructor',hourlyRateCents:12000});
  await services.payouts.setTrainingRate(organizer,slug,{trainingId:staffTraining,roleCode:'instructor',hourlyRateCents:15000});
  await services.payouts.setTrainingRate(organizer,slug,{userId:instructorA.id,hourlyRateCents:18000});
  await services.payouts.setTrainingRate(organizer,slug,{userId:instructorA.id,trainingId:staffTraining,hourlyRateCents:24000});
  payoutId=(await pool.query(`SELECT id::text FROM instructor_payouts WHERE training_id=$1::bigint AND staff_user_id=$2`,[staffTraining,instructorA.id])).rows[0].id;
  const results=await Promise.allSettled([services.payouts.approvePayout(organizer,slug,payoutId,{actualMinutes:90,explanation:'Sentetik onay'}),services.payouts.approvePayout(organizer,slug,payoutId,{actualMinutes:90,explanation:'Yarışan onay'})]);
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);assert.equal(results.filter(x=>x.status==='rejected').length,1);
  const payout=(await pool.query(`SELECT amount_cents::int,hourly_rate_cents,status FROM instructor_payouts WHERE id=$1::bigint`,[payoutId])).rows[0];assert.equal(payout.hourly_rate_cents,24000);assert.equal(payout.amount_cents,36000);assert.equal(payout.status,'approved');
  await services.payouts.setTrainingRate(organizer,slug,{userId:instructorA.id,trainingId:staffTraining,hourlyRateCents:30000});
  assert.equal((await pool.query(`SELECT amount_cents::int FROM instructor_payouts WHERE id=$1::bigint`,[payoutId])).rows[0].amount_cents,36000);
 });

 await t.test('AC-17: gerekçeli onaylı süre düzeltmesi önce/sonra ve aktör bilgisini saklar',async()=>{
  await assert.rejects(()=>services.payouts.correctApprovedPayout(organizer,slug,payoutId,{actualMinutes:120}),/gerekçesi/);
  const corrected=await services.payouts.correctApprovedPayout(organizer,slug,payoutId,{actualMinutes:120,reason:'Sentetik süre düzeltmesi'});assert.equal(corrected.amountCents,48000);
  const history=await pool.query(`SELECT before_minutes,after_minutes,before_amount_cents::int,after_amount_cents::int,actor_user_id,change_reason FROM instructor_payout_history WHERE payout_id=$1::bigint`,[payoutId]);assert.equal(history.rowCount,1);assert.equal(history.rows[0].before_minutes,90);assert.equal(history.rows[0].after_minutes,120);assert.equal(history.rows[0].before_amount_cents,36000);assert.equal(history.rows[0].after_amount_cents,48000);assert.equal(history.rows[0].actor_user_id,organizer.id);assert.equal(history.rows[0].change_reason,'Sentetik süre düzeltmesi');
  await services.payouts.markPayoutPaid(organizer,slug,payoutId,'Sentetik kayıt');await assert.rejects(()=>services.payouts.correctApprovedPayout(organizer,slug,payoutId,{actualMinutes:60,reason:'Ödenmiş düzeltme'}),/Ödenmiş/);
 });

 await t.test('AC-18: eğitmen yalnız kendi hakedişini görür; organizatör CSV’si formül hücresini korur',async()=>{
  await pool.query(`UPDATE "user" SET name=$2 WHERE id=$1`,[instructorB.id,'=2+2;Injected']);
  const ownA=await services.payouts.getPayoutDashboard(instructorA,slug),ownB=await services.payouts.getPayoutDashboard(instructorB,slug),organizerView=await services.payouts.getPayoutDashboard(organizer,slug);
  assert.ok(ownA.payouts.every(p=>p.staffUserId===instructorA.id));assert.ok(ownB.payouts.every(p=>p.staffUserId===instructorB.id));assert.ok(ownA.payouts.length>=1);assert.equal(ownB.payouts.length,1);
  assert.equal(organizerView.approvedCostCents,48000);assert.equal(organizerView.personTotals.length,1);assert.equal(organizerView.personTotals[0].staffUserId,instructorA.id);assert.equal(Number(organizerView.personTotals[0].totalCents),48000);
  const csv=await services.payouts.exportPayoutCsv(organizer,slug);assert.ok(csv.startsWith('\uFEFF'));assert.ok(csv.includes(';'));assert.ok(csv.includes("\"'=2+2;Injected\""));assert.ok(csv.includes('"Eğitim";'));
  await assert.rejects(()=>services.payouts.exportPayoutCsv(instructorA,slug),/organizatör/);
 });

 await t.test('program değişikliği katılımcı ve görevlilere tekil outbox kaydı ve yalnız yerel teslim üretir',async()=>{
  const id=await createSession(organizer,'Bildirim tekilliği',[{userId:instructorA.id,roleCode:'instructor'},{userId:instructorB.id,roleCode:'instructor'}]);
  await services.training.updateTraining(organizer,slug,id,{title:'Bildirim tekilliği',description:'',startsAtLocal:'2026-10-17T12:00',location:'Salon B',plannedMinutes:60,staff:[{userId:instructorA.id,roleCode:'instructor'},{userId:instructorB.id,roleCode:'instructor'}]});
  await services.training.updateTraining(organizer,slug,id,{title:'Bildirim tekilliği',description:'',startsAtLocal:'2026-10-17T13:00',location:'Salon C',plannedMinutes:60,staff:[{userId:instructorA.id,roleCode:'instructor'},{userId:instructorB.id,roleCode:'instructor'}]});
  const outbox=await pool.query(`SELECT count(*)::int AS n,count(DISTINCT recipient_email)::int AS recipients FROM email_outbox WHERE event_id=$1::bigint AND message_type='training_schedule_changed' AND deduplication_key LIKE $2`,[eventId,`training:${id}:%`]);assert.equal(outbox.rows[0].n,6);assert.equal(outbox.rows[0].recipients,3);
  const delivery=await services.outbox.dispatchLocalSyntheticOutboxBatch({eventId,limit:100});assert.equal(delivery.sent,7);
  const mailbox=await pool.query(`SELECT count(*)::int AS n FROM synthetic_local_mailbox_messages m JOIN email_outbox o ON o.id=m.outbox_id WHERE o.event_id=$1::bigint AND o.message_type='training_schedule_changed'`,[eventId]);assert.equal(mailbox.rows[0].n,7);
 });

 await t.test('temiz PDF açılır, taramadan geçmeyen PDF erişime eklenmez',async()=>{
  const id=await createSession(organizer,'PDF erişimi');
  const makePdf=marker=>Buffer.from(`%PDF-1.7\n${marker}\n%%EOF\n`);
  const uploaded=await services.training.uploadTrainingPdf(organizer,slug,id,'Sentetik sunum',{name:'sunum.pdf',type:'application/pdf',bytes:makePdf('CLEAN')});assert.equal(uploaded.scanStatus,'clean');
  const bytes=await services.training.readTrainingPdf(participant,slug,uploaded.id);assert.ok(bytes.toString().startsWith('%PDF-1.7'));
  await assert.rejects(()=>services.training.uploadTrainingPdf(organizer,slug,id,'Reddedilen sentetik PDF',{name:'red.pdf',type:'application/pdf',bytes:makePdf('SYNTHETIC-SCAN-REJECT')}),/temiz geçmedi/);
  const materials=await services.training.listTrainingMaterials(participant,slug,id);assert.equal(materials.length,1);assert.equal(materials[0].scanStatus,'clean');
 });

 const regOrg=await addUser('reg-org');
 const regOrg2=await addUser('reg-org2');
 const regDual=await addUser('reg-dual');
 const regAssistantOnly=await addUser('reg-asst');
 const regPart=await addUser('reg-part');
 await membership(regEventId,regOrg,'organizer');
 await membership(regEventId,regOrg,'instructor');
 await membership(regEventId,regOrg,'participant');
 await membership(regEventId,regOrg2,'organizer');
 await membership(regEventId,regDual,'assistant');
 await membership(regEventId,regDual,'participant');
 await membership(regEventId,regAssistantOnly,'assistant');
 await membership(regEventId,regPart,'participant');

 await t.test('regresyon 1: iptal edilen eğitimde tüm yeni işlemler 409 döner, eski kayıtlar korunur ve okunur',async()=>{
  const makePdf=marker=>Buffer.from(`%PDF-1.7\n${marker}\n%%EOF\n`);
  const cancelledId=(await services.training.createTraining(regOrg,regSlug,{
   title:'İptal regresyonu',description:'Önceki kayıt',startsAtLocal:'2026-11-10T10:00',location:'Salon R',plannedMinutes:60,
   staff:[{userId:regOrg.id,roleCode:'instructor'},{userId:regDual.id,roleCode:'assistant'}],
  })).id;
  await services.payouts.setTrainingRate(regOrg2,regSlug,{roleCode:'instructor',hourlyRateCents:10000});
  await services.payouts.setTrainingRate(regOrg2,regSlug,{roleCode:'assistant',hourlyRateCents:5000});
  const preNote=await services.training.addTrainingMaterial(regOrg,regSlug,cancelledId,{kind:'note',title:'Eski not',content:'İptal öncesi not'});
  const prePdf=await services.training.uploadTrainingPdf(regOrg,regSlug,cancelledId,'Eski PDF',{name:'eski.pdf',type:'application/pdf',bytes:makePdf('BEFORE-CANCEL')});
  const preQ=await services.training.createTrainingQuestion(regPart,regSlug,cancelledId,'Eski soru?');
  await services.training.saveTrainingReview(regPart,regSlug,cancelledId,4,'Eski yorum');
  const preQr=await services.training.issueAttendanceQr(regOrg,regSlug,cancelledId,300);
  const regOrgPayoutId=(await pool.query(`SELECT id::text FROM instructor_payouts WHERE training_id=$1::bigint AND staff_user_id=$2`,[cancelledId,regOrg.id])).rows[0].id;
  const regDualPayoutId=(await pool.query(`SELECT id::text FROM instructor_payouts WHERE training_id=$1::bigint AND staff_user_id=$2`,[cancelledId,regDual.id])).rows[0].id;
  // Onaylı eski hakediş iptalden sonra değişmemeli.
  await services.payouts.approvePayout(regOrg2,regSlug,regOrgPayoutId,{actualMinutes:60,explanation:'İptal öncesi onay'});
  const paidCheckId=(await services.training.createTraining(regOrg,regSlug,{
   title:'Ödenmiş hakediş',description:'',startsAtLocal:'2026-11-11T10:00',location:'Salon R2',plannedMinutes:60,
   staff:[{userId:regOrg.id,roleCode:'instructor'}],
  })).id;
  const paidPayoutId=(await pool.query(`SELECT id::text FROM instructor_payouts WHERE training_id=$1::bigint AND staff_user_id=$2`,[paidCheckId,regOrg.id])).rows[0].id;
  await services.payouts.approvePayout(regOrg2,regSlug,paidPayoutId,{actualMinutes:60,explanation:'Ödeme öncesi onay'});
  await services.payouts.markPayoutPaid(regOrg2,regSlug,paidPayoutId,'Ödendi');

  await services.training.cancelTraining(regOrg,regSlug,cancelledId);
  await services.training.cancelTraining(regOrg,regSlug,paidCheckId);

  await assertHttpStatus(()=>services.training.recordManualAttendance(regOrg,regSlug,cancelledId,{userId:regPart.id,status:'present'}),409,/İptal edilmiş/);
  await assertHttpStatus(()=>services.training.issueAttendanceQr(regOrg,regSlug,cancelledId,300),409,/İptal edilmiş/);
  await assertHttpStatus(()=>services.training.submitAttendanceQr(regPart,regSlug,cancelledId,preQr.code),409,/İptal edilmiş/);
  await assertHttpStatus(()=>services.payouts.approvePayout(regOrg2,regSlug,regDualPayoutId,{actualMinutes:60}),409,/İptal edilmiş/);
  await assertHttpStatus(()=>services.payouts.updatePendingPayoutDuration(regOrg2,regSlug,regDualPayoutId,{actualMinutes:30}),409,/İptal edilmiş/);
  await assertHttpStatus(()=>services.training.addTrainingMaterial(regOrg,regSlug,cancelledId,{kind:'note',title:'Yeni',content:'Kapalı'}),409,/İptal edilmiş/);
  await assertHttpStatus(()=>services.training.addTrainingMaterial(regOrg,regSlug,cancelledId,{kind:'link',title:'Link',content:'https://example.test'}),409,/İptal edilmiş/);
  await assertHttpStatus(()=>services.training.uploadTrainingPdf(regOrg,regSlug,cancelledId,'Yeni PDF',{name:'yeni.pdf',type:'application/pdf',bytes:makePdf('AFTER-CANCEL')}),409,/İptal edilmiş/);
  await assertHttpStatus(()=>services.training.createTrainingQuestion(regPart,regSlug,cancelledId,'Yeni soru?'),409,/İptal edilmiş/);
  await assertHttpStatus(()=>services.training.saveTrainingReview(regPart,regSlug,cancelledId,5,'Yeni yorum'),409,/İptal edilmiş/);

  assert.equal(await countAttendance(cancelledId,regPart),0);
  const pendingAfter=(await pool.query(`SELECT status FROM instructor_payouts WHERE id=$1::bigint`,[regDualPayoutId])).rows[0];
  assert.equal(pendingAfter.status,'pending');
  const approvedAfter=(await pool.query(`SELECT status,amount_cents::int FROM instructor_payouts WHERE id=$1::bigint`,[regOrgPayoutId])).rows[0];
  assert.equal(approvedAfter.status,'approved');assert.equal(approvedAfter.amount_cents,10000);
  const paidAfter=(await pool.query(`SELECT status,amount_cents::int FROM instructor_payouts WHERE id=$1::bigint`,[paidPayoutId])).rows[0];
  assert.equal(paidAfter.status,'paid');assert.equal(paidAfter.amount_cents,10000);

  // Eski kayıtlar okunabilmeli.
  const mats=await services.training.listTrainingMaterials(regPart,regSlug,cancelledId);
  assert.equal(mats.length,2);assert.ok(mats.some(m=>m.id===preNote.id));assert.ok(mats.some(m=>m.id===prePdf.id));
  const pdfBytes=await services.training.readTrainingPdf(regPart,regSlug,prePdf.id);
  assert.ok(pdfBytes.toString().startsWith('%PDF-1.7'));
  const qs=await services.training.listTrainingQuestions(regPart,regSlug,cancelledId);
  assert.equal(qs.length,1);assert.equal(qs[0].id,preQ.id);
  const rv=await services.training.getTrainingReview(regPart,regSlug,cancelledId);
  assert.equal(rv.rating,4);assert.equal(rv.comment,'Eski yorum');
  const dash=await services.payouts.getPayoutDashboard(regOrg2,regSlug);
  assert.equal(dash.payouts.find(p=>p.id===regDualPayoutId).trainingStatus,'cancelled');
 });

 await t.test('regresyon 3: kendi tarifesi 403, kendi yoklaması 403, çift rol QR kuralı ve tarife denetim kaydı',async()=>{
  const sessionA=(await services.training.createTraining(regOrg,regSlug,{
   title:'Dual görevli eğitim',description:'',startsAtLocal:'2026-11-12T10:00',location:'Salon A',plannedMinutes:60,
   staff:[{userId:regDual.id,roleCode:'assistant'}],
  })).id;
  const sessionB=(await services.training.createTraining(regOrg,regSlug,{
   title:'Dual katılımcı eğitim',description:'',startsAtLocal:'2026-11-13T10:00',location:'Salon B',plannedMinutes:60,staff:[],
  })).id;
  const qrA=await services.training.issueAttendanceQr(regOrg,regSlug,sessionA,300);
  const qrB=await services.training.issueAttendanceQr(regOrg,regSlug,sessionB,300);

  // Kendi kişisel tarifesi 403 (kişi ve kişi+eğitim).
  await assertHttpStatus(()=>services.payouts.setTrainingRate(regOrg,regSlug,{userId:regOrg.id,hourlyRateCents:50000}),403,/Kendiniz/);
  await assertHttpStatus(()=>services.payouts.setTrainingRate(regOrg,regSlug,{userId:regOrg.id,trainingId:sessionA,hourlyRateCents:50000}),403,/Kendiniz/);
  // Göreve ait genel tarife ayarlanabilir ve eski/yeni tutar denetim kaydına yazılır.
  const firstRate=await services.payouts.setTrainingRate(regOrg,regSlug,{trainingId:sessionA,roleCode:'assistant',hourlyRateCents:6000});
  await services.payouts.setTrainingRate(regOrg,regSlug,{trainingId:sessionA,roleCode:'assistant',hourlyRateCents:7500});
  const audits=(await pool.query(
   `SELECT actor_user_id,resource_id,metadata FROM audit_logs WHERE event_id=$1::bigint AND action='payout:rate_set' AND resource_id=$2 ORDER BY id`,
   [regEventId,firstRate.id],
  )).rows;
  assert.equal(audits.length,2);
  assert.equal(audits[0].actor_user_id,regOrg.id);
  assert.equal(audits[0].metadata.scope,'training_role');
  assert.equal(audits[0].metadata.userId,null);
  assert.equal(audits[0].metadata.oldHourlyRateCents,null);
  assert.equal(audits[0].metadata.newHourlyRateCents,6000);
  assert.equal(audits[1].metadata.oldHourlyRateCents,6000);
  assert.equal(audits[1].metadata.newHourlyRateCents,7500);

  // Başka biri için kişisel tarife de denetim kaydında kişi ve tutar taşır.
  const personRate=await services.payouts.setTrainingRate(regOrg,regSlug,{userId:regDual.id,hourlyRateCents:8000});
  const personAudit=(await pool.query(
   `SELECT metadata FROM audit_logs WHERE event_id=$1::bigint AND action='payout:rate_set' AND resource_id=$2 ORDER BY id DESC LIMIT 1`,
   [regEventId,personRate.id],
  )).rows[0];
  assert.equal(personAudit.metadata.scope,'person');
  assert.equal(personAudit.metadata.userId,regDual.id);
  assert.equal(personAudit.metadata.oldHourlyRateCents,null);
  assert.equal(personAudit.metadata.newHourlyRateCents,8000);

  // Hiç kimse kendi yoklamasını elle yazamaz veya düzeltemez.
  await assertHttpStatus(()=>services.training.recordManualAttendance(regOrg,regSlug,sessionB,{userId:regOrg.id,status:'present'}),403,/Kendi yoklamanızı/);
  await assertHttpStatus(()=>services.training.recordManualAttendance(regDual,regSlug,sessionA,{userId:regDual.id,status:'present'}),403,/Kendi yoklamanızı/);
  // Yeni bir eğitimde çift rollü kullanıcı (yardımcı + katılımcı): görevli olmadığı eğitimde QR ile katılır, görevli olduğu eğitimde 403 alır ve kayıt oluşmaz.
  const sessionC=(await services.training.createTraining(regOrg,regSlug,{
   title:'Dual boş QR eğitim',description:'',startsAtLocal:'2026-11-14T10:00',location:'Salon C',plannedMinutes:60,staff:[],
  })).id;
  const qrC=await services.training.issueAttendanceQr(regOrg,regSlug,sessionC,300);
  const dualDash=await services.training.getTrainingDashboard(regDual,regSlug);
  assert.equal(dualDash.isParticipant,true);
  assert.ok(dualDash.attendance.length>=1);
  assert.equal((await services.training.submitAttendanceQr(regDual,regSlug,sessionC,qrC.code)).status,'present');
  assert.equal(await countAttendance(sessionC,regDual),1);
  await assertHttpStatus(()=>services.training.submitAttendanceQr(regDual,regSlug,sessionA,qrA.code),403,/Görevli olduğunuz/);
  assert.equal(await countAttendance(sessionA,regDual),0);
  // Başka biri yoklama yazdıktan sonra da kişi kendi yoklamasını düzeltemez (403).
  await services.training.recordManualAttendance(regOrg,regSlug,sessionA,{userId:regDual.id,status:'absent'});
  await assertHttpStatus(()=>services.training.recordManualAttendance(regDual,regSlug,sessionA,{userId:regDual.id,status:'present',correctionReason:'Kendi düzeltmem'}),403,/Kendi yoklamanızı/);
  assert.equal((await pool.query(`SELECT status FROM training_attendance WHERE training_id=$1::bigint AND user_id=$2`,[sessionA,regDual.id])).rows[0].status,'absent');
  await assertHttpStatus(()=>services.training.submitAttendanceQr(regAssistantOnly,regSlug,sessionB,qrB.code),403,/katılımcı/);
 });

 await t.test('regresyon 4: geçersiz/sınır dışı kimlik, NUL karakteri ve takvim dışı tarih 400 döner',async()=>{
  const validId=(await services.training.createTraining(regOrg,regSlug,{
   title:'Validasyon eğitimi',description:'',startsAtLocal:'2028-02-29T10:00',location:'Salon V',plannedMinutes:60,staff:[],
  })).id;
  for(const badId of ['abc','0','-1','01','9223372036854775808','1\0']){
   await assertHttpStatus(()=>services.training.listTrainingAttendance(regOrg,regSlug,badId),400,/kimliği geçersiz/);
   await assertHttpStatus(()=>services.training.listTrainingMaterials(regOrg,regSlug,badId),400,/kimliği geçersiz/);
   await assertHttpStatus(()=>services.training.listTrainingQuestions(regOrg,regSlug,badId),400,/kimliği geçersiz/);
   await assertHttpStatus(()=>services.training.readTrainingPdf(regOrg,regSlug,badId),400,/kimliği geçersiz/);
   await assertHttpStatus(()=>services.training.answerTrainingQuestion(regOrg,regSlug,badId,'Yanıt'),400,/kimliği geçersiz/);
   await assertHttpStatus(()=>services.training.uploadTrainingPdf(regOrg,regSlug,badId,'PDF',{name:'a.pdf',type:'application/pdf',bytes:Buffer.from('%PDF-1.7\nX\n%%EOF\n')}),400,/kimliği geçersiz/);
   await assertHttpStatus(()=>services.payouts.approvePayout(regOrg2,regSlug,badId,{actualMinutes:60}),400,/kimliği geçersiz/);
   await assertHttpStatus(()=>services.payouts.correctApprovedPayout(regOrg2,regSlug,badId,{actualMinutes:60,reason:'Test'}),400,/kimliği geçersiz/);
   await assertHttpStatus(()=>services.payouts.markPayoutPaid(regOrg2,regSlug,badId,'Test'),400,/kimliği geçersiz/);
   await assertHttpStatus(()=>services.payouts.setTrainingRate(regOrg2,regSlug,{trainingId:badId,roleCode:'instructor',hourlyRateCents:1000}),400,/kimliği geçersiz/);
  }
  await assertHttpStatus(()=>services.training.createTraining(regOrg,regSlug,{title:'Bad\0Title',startsAtLocal:'2026-11-15T10:00',location:'A',plannedMinutes:60,staff:[]}),400,/geçersiz karakter/);
  await assertHttpStatus(()=>services.training.addTrainingMaterial(regOrg,regSlug,validId,{kind:'note',title:'N',content:'Bad\0Body'}),400,/geçersiz karakter/);
  await assertHttpStatus(()=>services.training.uploadTrainingPdf(regOrg,regSlug,validId,'Bad\0Pdf',{name:'a.pdf',type:'application/pdf',bytes:Buffer.from('%PDF-1.7\nX\n%%EOF\n')}),400,/geçersiz karakter/);
  await assertHttpStatus(()=>services.training.createTrainingQuestion(regPart,regSlug,validId,'Bad\0Q'),400,/geçersiz karakter/);
  await assertHttpStatus(()=>services.training.submitAttendanceQr(regPart,regSlug,validId,'bad\0code'),400,/geçersiz karakter/);
  await assertHttpStatus(()=>services.training.getTrainingDashboard(regOrg,`${regSlug}\0x`),400,/geçersiz karakter/);
  await assertHttpStatus(()=>services.payouts.setTrainingRate(regOrg2,regSlug,{userId:`bad\0user`,hourlyRateCents:1000}),400,/geçersiz karakter/);
  for(const badDate of ['2027-02-31T10:00','2027-02-29T10:00','2027-04-31T10:00','2027-13-01T10:00','2027-01-01T24:00','2027-01-01T10:60']){
   await assertHttpStatus(()=>services.training.createTraining(regOrg,regSlug,{title:'Tarih test',startsAtLocal:badDate,location:'A',plannedMinutes:60,staff:[]}),400,/geçersiz/);
  }
 });

 await t.test('regresyon 2 & 5: CSS modülleri site temasını izler; QR bağlantı hash’i taşır ve kalıcı depolama kullanmaz',async()=>{
  for(const relPath of ['src/app/components/training.module.css','src/app/components/payouts.module.css']){
   const css=readFileSync(join(root,relPath),'utf8');
   assert.equal(css.includes('prefers-color-scheme'),false,`${relPath} must not branch on OS theme`);
   assert.equal(css.includes(':global(body)'),false,`${relPath} must not override body`);
   assert.equal(css.includes(':global(main.site-shell)'),false,`${relPath} must not override main.site-shell`);
  }
  const panel=readFileSync(join(root,'src/app/components/training-panel.tsx'),'utf8');
  assert.ok(panel.includes('joinUrl.hash = new URLSearchParams({ training: id, code: result.code }).toString()'));
  assert.ok(panel.includes('QRCode.toDataURL(joinUrl.toString()'));
  assert.ok(panel.includes('window.history.replaceState'));
  assert.equal(panel.includes('localStorage'),false);
  assert.equal(panel.includes('sessionStorage'),false);
  assert.equal(panel.includes('console.log'),false);
 });
});
