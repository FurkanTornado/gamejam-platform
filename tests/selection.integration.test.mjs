import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { Pool } from 'pg';
import { istanbulDay } from '../src/lib/applications/istanbul-day.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const next=join(root,'node_modules/next/dist/bin/next');
async function freePort() {
  const s=createServer();
  await new Promise((r,j)=>s.once('error',j).listen(0,'127.0.0.1',r));
  const port=s.address().port;
  await new Promise(r=>s.close(r)); return port;
}
// Load server services using the installed Next compiler, as in the document tests.
function loadServices() {
  const require=createRequire(import.meta.url), Module=require('node:module');
  const swc=require('next/dist/build/swc'), resolve=Module._resolveFilename, old=Module._extensions['.ts'];
  try {
    Module._resolveFilename=function(spec,...args) {
      return resolve.call(this,spec.startsWith('@/')?join(root,'src',spec.slice(2)):spec,...args);
    };
    Module._extensions['.ts']=(module,filename)=>{
      const {code}=swc.transformSync(readFileSync(filename,'utf8'),{
        jsc:{parser:{syntax:'typescript'},target:'es2022'},module:{type:'commonjs'}});
      module._compile(code,filename);
    };
    return { selection:require(join(root,'src/lib/selection/selection-service.ts')),
      github:require(join(root,'src/lib/selection/github-adapter.ts')),
      outbox:require(join(root,'src/lib/applications/outbox-service.ts')),
      pool:require(join(root,'src/lib/db/pool.ts')).getDatabasePool() };
  } finally {
    Module._resolveFilename=resolve;
    if(old)Module._extensions['.ts']=old; else delete Module._extensions['.ts'];
  }
}

test('Istanbul registration day changes at local midnight',async t=>{
  for(const [instant,expected] of [
    ['2026-12-23T20:59:00Z','2026-12-23'],
    ['2026-12-23T21:00:00Z','2026-12-24'],
    ['2026-12-23T23:30:00Z','2026-12-24'],
    ['2026-12-24T00:00:00Z','2026-12-24'],
  ]) await t.test(instant,()=>assert.equal(istanbulDay(new Date(instant)),expected));
});

test('G01 selection and participation enforce event boundaries and concurrency',async t=>{
  const url=new URL(process.env.DATABASE_URL ?? '');
  assert.equal(url.hostname,'127.0.0.1');
  assert.equal(url.pathname,'/gamejam_g03_integration');
  const pool=new Pool({connectionString:url.toString(),max:8});
  const run=Date.now().toString(36)+Math.random().toString(36).slice(2,6);
  const users=[], events=[];
  let child,logs='';
  const port=await freePort(), base='http://127.0.0.1:'+port;
  process.env.BETTER_AUTH_SECRET ||= 'synthetic-selection-test-secret-32chars';
  const services=loadServices();
  t.after(async()=>{
    if(child && child.exitCode===null) {
      child.kill('SIGTERM');
      await Promise.race([new Promise(r=>child.once('exit',r)),delay(5000).then(()=>child.kill('SIGKILL'))]);
    }
    // Event theme history is append-only. The isolated database is discarded by the runner.
    await pool.end(); await services.pool.end();
  });
  child=spawn(process.execPath,[next,'start','--hostname','127.0.0.1','--port',String(port)],{
    cwd:root,env:{...process.env,NODE_ENV:'production',BETTER_AUTH_URL:base,NEXT_TELEMETRY_DISABLED:'1'},
    stdio:['ignore','ignore','pipe']});
  child.stderr.on('data',c=>{logs=(logs+c).slice(-5000);});
  let ready=false;
  for(let i=0;i<100;i++) {
    if(child.exitCode!==null)throw new Error(logs);
    try { if((await fetch(base+'/api/me')).status===401){ready=true;break;} } catch {}
    await delay(200);
  }
  assert.ok(ready,'Next server did not start: '+logs);
  async function req(path,account,body,method=body?'POST':'GET') {
    const headers={origin:base};
    if(account)headers.cookie=account.cookie;
    if(body!==undefined)headers['content-type']='application/json';
    if(account?.ip)headers['x-forwarded-for']=account.ip;
    const r=await fetch(base+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body)});
    const text=await r.text(); let json;try{json=JSON.parse(text);}catch{}
    return {status:r.status,json,text,cookie:(r.headers.getSetCookie?.()??[]).map(v=>v.split(';')[0]).join('; ')};
  }
  function ok(r,status=200){assert.equal(r.status,status,r.json?.error?.message ?? r.text.slice(0,300));return r.json;}
  async function account(label,index) {
    const email=label+'.'+run+'@synthetic.test',password='SyntheticPass!123456Aa';
    const ip='198.51.100.'+(150+index);
    const id=ok(await req('/api/auth/sign-up/email',{ip},{name:'Synthetic '+label,email,password})).user.id;
    users.push(id);
    await pool.query("UPDATE user_profiles SET account_status='active' WHERE user_id=$1",[id]);
    const login=await req('/api/auth/sign-in/email',{ip},{email,password});ok(login);
    return {id,cookie:login.cookie,ip};
  }
  const org=await account('organizer',0), second=await account('reviewer',1),
    a=await account('alpha',2), b=await account('beta',3), outsider=await account('outsider',4);
  async function event(label,capacity=1) {
    const slug='selection-'+label+'-'+run;
    const row=(await pool.query(`INSERT INTO events(slug,name,event_year,description,event_date,status,settings)
      SELECT $1,$1,2026,'Synthetic fixture','2026-10-17','published',
        jsonb_set(settings,'{categories}', $2::jsonb)
      FROM events WHERE slug='yerel-game-jam-yayinlandi' RETURNING id::text,settings`,
      [slug,JSON.stringify([{name:'Test',capacity}])])).rows[0];
    events.push(row.id);
    await pool.query(`INSERT INTO event_memberships(event_id,user_id,role_code,assigned_by)
      VALUES($1,$2,'organizer',$2),($1,$3,'organizer',$2)`,[row.id,org.id,second.id]);
    await pool.query("INSERT INTO event_selection_settings(event_id,response_deadline) VALUES($1,clock_timestamp()+interval '1 day')",[row.id]);
    return {id:row.id,slug,settings:row.settings,path:'/api/organizer/events/'+slug+'/selection'};
  }
  async function application(e,owner,label,verified=true,status='under_review',year=1,number='SYN_'+label) {
    const email=label.replace(/[^a-z0-9]/gi,'').toLowerCase()+'.'+run+'@baun.edu.tr';
    const row=(await pool.query(`INSERT INTO event_applications(event_id,applicant_user_id,full_name,student_number,
      phone,university_email,email_mailbox_channel,faculty,department,class_year,gpa,category,
      application_status,email_verification_status,verified_email_address,email_verified_at,
      student_status_verification,student_status_reviewed_at)
      VALUES($1,$2,$3,$4,'+905551112233',$5,'baun_student_mail','Synthetic faculty','Synthetic department',$6,3,'Test',
      $7,'verified',$5,clock_timestamp(),$8,CASE WHEN $8='verified' THEN clock_timestamp() ELSE NULL END)
      RETURNING id::text`,[e.id,owner.id,label,number.slice(0,18)+run.slice(-10),email,year,status,verified?'verified':'unverified'])).rows[0];
    return row.id;
  }
  const action=(e,who,body)=>req(e.path,who,body);
  const decide=(e,id,decision='accepted',reason='')=>action(e,org,{action:'decide',id,decision,reason});
  const list=(e,who=org,query='')=>req(e.path+query,who);
  await t.test('AC-02: twenty simultaneous last-place decisions',async()=>{
    // Widen the critical section so a missing event lock is observable.
    await pool.query(`CREATE FUNCTION synthetic_selection_delay() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN PERFORM pg_sleep(0.04); RETURN NEW; END $$`);
    await pool.query(`CREATE TRIGGER synthetic_selection_delay BEFORE INSERT ON participation_invitations
      FOR EACH ROW EXECUTE FUNCTION synthetic_selection_delay()`);
    try {
      for(let i=0;i<20;i++) {
        const e=await event('race'+i);
        const x=await application(e,a,'a'+i),y=await application(e,b,'b'+i);
        const rs=await Promise.all([decide(e,x,'accepted','Synthetic race'),decide(e,y,'accepted','Synthetic race')]);
        assert.deepEqual(rs.map(r=>r.status).sort(),[200,409], 'last place round '+i);
        const n=(await pool.query("SELECT count(*)::int n FROM participation_invitations WHERE event_id=$1 AND status='pending'",[e.id])).rows[0].n;
        assert.equal(n,1);
      }
    } finally {
      await pool.query('DROP TRIGGER synthetic_selection_delay ON participation_invitations');
      await pool.query('DROP FUNCTION synthetic_selection_delay()');
    }
  });
  await t.test('AC-02: capacity reduction races acceptance',async()=>{
    for(let i=0;i<5;i++) {
      const e=await event('reduce'+i,1),id=await application(e,a,'reduce'+i);
      const payload={name:e.slug,year:2026,description:'Synthetic fixture',eventDate:'2026-10-17',
        status:'published',location:'',contactEmail:'',rules:'',registrationOpenDate:null,registrationCloseDate:null,
        settings:{...e.settings,categories:[{name:'Test',capacity:0}]}};
      // Theme is required by the event editor contract.
      payload.theme=(await pool.query('SELECT theme FROM event_theme_versions WHERE event_id=$1',[e.id])).rows[0].theme;
      const [accept,edit]=await Promise.all([decide(e,id),req('/api/organizer/events/'+e.slug,org,payload,'PATCH')]);
      assert.deepEqual([accept.status,edit.status].sort(),[200,409]);
      const state=(await pool.query(`SELECT (settings->'categories'->0->>'capacity')::int capacity,
        (SELECT count(*)::int FROM participation_invitations WHERE event_id=$1 AND status='pending') used
        FROM events WHERE id=$1`,[e.id])).rows[0];
      assert.ok(state.used<=state.capacity);
      for(const categories of [[],[{name:'Renamed',capacity:1}]]) {
        const r=await req('/api/organizer/events/'+e.slug,org,{...payload,settings:{...e.settings,categories}},'PATCH');
        assert.equal(r.status,409);
      }
    }
  });
  await t.test('AC-03: previous rejections, verified identity and weighted scoring',async()=>{
    const old=await event('old'), e=await event('ranking',3);
    await application(old,a,'old-a',true,'rejected',1,'SYN_match');
    await application(old,outsider,'old-unverified',false,'rejected',1,'SYN_unverified');
    const x=await application(e,a,'rank-a',true,'under_review',2,'SYN_match');
    const y=await application(e,b,'rank-b',false,'under_review',1,'SYN_unverified');
    const initialSettings=ok(await list(e)).settings;
    ok(await action(e,org,{action:'settings',settings:initialSettings}));
    const settings={criteria:[{key:'skill',label:'Skill',weight:3},{key:'portfolio',label:'Portfolio',weight:1}],
      classPriority:0,rejectionPriority:0,responseDeadline:new Date(Date.now()+86400000).toISOString()};
    ok(await action(e,org,{action:'settings',settings}));
    for(const [id,score] of [[x,60],[y,70]])
      ok(await action(e,org,{action:'evaluate',id,scores:{skill:score,portfolio:score},note:'Synthetic private note'}));
    let rows=ok(await list(e)).rows;
    assert.deepEqual(rows.map(r=>r.id),[y,x]);
    assert.equal(rows.find(r=>r.id===x).previousRejections.length,1);
    assert.equal(rows.find(r=>r.id===y).previousRejections.length,0);
    ok(await action(e,org,{action:'settings',settings:{...settings,rejectionPriority:20,classPriority:2}}));
    rows=ok(await list(e)).rows;
    assert.deepEqual(rows.map(r=>r.id),[x,y]);
    assert.equal(rows[0].total,82);
    const otherRows=ok(await list(e,second)).rows;
    assert.ok(otherRows.every(r=>r.myNote==='' && Object.keys(r.myScores).length===0));
    ok(await action(e,second,{action:'evaluate',id:x,scores:{skill:100,portfolio:20},note:'Second private note'}));
    assert.equal(ok(await list(e,second)).rows[0].myNote,'Second private note');
    assert.equal(ok(await list(e,org)).rows[0].total,92);
    assert.equal(ok(await list(e,org)).rows[0].myNote,'Synthetic private note');
    assert.equal(ok(await list(e,org,'?classYear=2&previousRejection=true&size=1')).count,1);
    assert.equal(ok(await list(e,org,'?page=2&size=1')).rows.length,1);
    assert.equal((await list(e,a)).status,403);
    assert.equal((await list(e,outsider)).status,403);
    const own=ok(await req('/api/events/'+e.slug+'/applications/me',a));
    assert.ok(!JSON.stringify(own).includes('Synthetic private note'));
    assert.ok(!JSON.stringify(own).includes('myScores'));
    assert.equal((await decide(e,y)).status,409);
  });
  await t.test('AC-04: delivery failure preserves acceptance and can be retried',async()=>{
    const e=await event('outbox'),id=await application(e,a,'outbox');
    ok(await decide(e,id));
    const result=await services.outbox.dispatchLocalSyntheticOutboxBatch({eventId:e.id,deliver:async()=>{throw Error('Synthetic failure');}});
    assert.equal(result.retryScheduled,1);
    const messages=ok(await list(e,org,'?outbox=1')).messages;
    assert.equal(messages[0].status,'retry_scheduled');
    assert.equal((await pool.query('SELECT application_status FROM event_applications WHERE id=$1',[id])).rows[0].application_status,'accepted');
    ok(await action(e,org,{action:'retry',id:messages[0].id}));
    assert.equal((await services.outbox.dispatchLocalSyntheticOutboxBatch({eventId:e.id})).sent,1);
    assert.equal(ok(await list(e,org,'?outbox=1')).messages[0].status,'sent');
  });
  await t.test('AC-05: invitation owner and concurrent single use, activation remains single use',async()=>{
    const e=await event('participation'),x=await application(e,a,'participation');
    ok(await decide(e,x));
    const path='/api/events/'+e.slug+'/participation';
    const inv=ok(await req(path,a)).invitation;
    assert.ok(inv.code);
    assert.equal(ok(await req(path,b)).invitation,null);
    assert.equal((await req(path,b,{code:inv.code,decision:'confirm'})).status,400);
    const rs=await Promise.all([req(path,a,{code:inv.code,decision:'confirm'}),req(path,a,{code:inv.code,decision:'confirm'})]);
    assert.deepEqual(rs.map(r=>r.status).sort(),[200,400]);
    assert.equal((await pool.query("SELECT count(*)::int n FROM event_memberships WHERE event_id=$1 AND user_id=$2 AND role_code='participant'",[e.id,a.id])).rows[0].n,1);
    assert.equal((await pool.query('SELECT token_hash FROM participation_invitations WHERE application_id=$1',[x])).rows[0].token_hash.length,64);
    const target=await account('activation',5);
    const tokenHash=(await import('node:crypto')).createHash('sha256').update('synthetic-activation-token-'+run).digest('hex');
    await pool.query("INSERT INTO one_time_tokens(user_id,purpose,token_hash,expires_at) VALUES($1,'account_activation',$2,clock_timestamp()+interval '1 hour')",[target.id,tokenHash]);
    const body={mode:'consume',purpose:'account_activation',token:'synthetic-activation-token-'+run,newPassword:'SyntheticNewPass!123Aa'};
    const activation=await Promise.all([req('/api/auth/tokens',null,body),req('/api/auth/tokens',null,body)]);
    assert.deepEqual(activation.map(r=>r.status).sort(),[200,400]);
  });
  await t.test('expired invitation frees place and next waitlisted candidate is invited',async()=>{
    const e=await event('expiry'),x=await application(e,a,'expiry-a'),y=await application(e,b,'expiry-b');
    ok(await decide(e,x,'accepted','Synthetic selection'));
    ok(await decide(e,y,'waitlisted'));
    const path='/api/events/'+e.slug+'/participation';
    const code=ok(await req(path,a)).invitation.code;
    await pool.query("UPDATE participation_invitations SET expires_at=clock_timestamp()-interval '1 second' WHERE application_id=$1",[x]);
    assert.equal(ok(await req(path,a)).invitation,null);
    assert.equal((await req(path,a,{code,decision:'confirm'})).status,400);
    ok(await action(e,org,{action:'invite_next',category:'Test'}));
    const next=ok(await req(path,b)).invitation;
    ok(await req(path,b,{code:next.code,decision:'decline'}));
    assert.equal((await pool.query("SELECT count(*)::int n FROM participation_invitations WHERE event_id=$1 AND status IN ('pending','confirmed')",[e.id])).rows[0].n,0);
    assert.equal(ok(await list(e,org,'?outbox=1')).messages[0].type,'waitlist_invited');
  });
  await t.test('AC-21: local GitHub timeout and failure preserve manual evaluation',async()=>{
    const e=await event('github'),id=await application(e,a,'github');
    const principal={userId:org.id,accountStatus:'active',globalRoles:[],eventMemberships:[
      {eventId:e.id,roleCode:'organizer',status:'active'}]};
    for(const mode of ['timeout','error']) {
      const r=await services.selection.checkApplicationGithub(principal,e.slug,id,services.github.localGithubTestAdapter(mode));
      assert.equal(r.status,mode);
      assert.equal((await pool.query('SELECT status FROM github_review_checks WHERE application_id=$1',[id])).rows[0].status,mode);
    }
    ok(await action(e,org,{action:'evaluate',id,scores:{general:75},note:'Manual review'}));
  });
  await t.test('CSV neutralizes formula prefixes and excludes private notes',async()=>{
    const e=await event('csv',2),x=await application(e,a,'=SUM(1,2)',true,'under_review',1,'SYN_csv_a'),y=await application(e,b,'+test',true,'under_review',1,'SYN_csv_b');
    ok(await decide(e,x,'accepted','Synthetic selection'));
    ok(await decide(e,y,'waitlisted'));
    const r=await req(e.path+'/export',org);
    assert.equal(r.status,200);
    assert.ok(r.text.includes(`"'=SUM(1,2)"`));
    assert.ok(r.text.includes(`"'+test"`));
    assert.ok(!r.text.includes('private'));
    assert.equal((await req(e.path+'/export',a)).status,403);
  });
});
