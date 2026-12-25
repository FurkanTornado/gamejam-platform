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
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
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
  const swc=require('next/dist/build/swc'), resolve=Module._resolveFilename,
    oldTs=Module._extensions['.ts'], oldTsx=Module._extensions['.tsx'], oldCss=Module._extensions['.css'];
  try {
    Module._resolveFilename=function(spec,...args) {
      return resolve.call(this,spec.startsWith('@/')?join(root,'src',spec.slice(2)):spec,...args);
    };
    Module._extensions['.ts']=(module,filename)=>{
      const {code}=swc.transformSync(readFileSync(filename,'utf8'),{
        jsc:{parser:{syntax:'typescript'},target:'es2022'},module:{type:'commonjs'}});
      module._compile(code,filename);
    };
    Module._extensions['.tsx']=(module,filename)=>{
      const {code}=swc.transformSync(readFileSync(filename,'utf8'),{
        jsc:{parser:{syntax:'typescript',tsx:true},transform:{react:{runtime:'automatic'}},target:'es2022'},module:{type:'commonjs'}});
      module._compile(code,filename);
    };
    Module._extensions['.css']=(module)=>{
      module.exports=new Proxy({},{get:(_,prop)=>String(prop)});
    };
    return { selection:require(join(root,'src/lib/selection/selection-service.ts')),
      selectionView:require(join(root,'src/app/components/selection-view.tsx')),
      selectionPanel:require(join(root,'src/app/components/selection-panel.tsx')),
      github:require(join(root,'src/lib/selection/github-adapter.ts')),
      outbox:require(join(root,'src/lib/applications/outbox-service.ts')),
      pool:require(join(root,'src/lib/db/pool.ts')).getDatabasePool() };
  } finally {
    Module._resolveFilename=resolve;
    if(oldTs)Module._extensions['.ts']=oldTs; else delete Module._extensions['.ts'];
    if(oldTsx)Module._extensions['.tsx']=oldTsx; else delete Module._extensions['.tsx'];
    if(oldCss)Module._extensions['.css']=oldCss; else delete Module._extensions['.css'];
  }
}

test('SelectionCard renders empty selected decision option and disables disallowed options',()=>{
  const services=loadServices();
  const { SelectionCard } = services.selectionView;
  const settings={criteria:[{key:'general',label:'Genel',weight:1}],classPriority:0,rejectionPriority:0,responseDeadline:'2027-01-01T12:00:00.000Z'};
  const baseRow={id:'1',fullName:'Synthetic Candidate',category:'Test',classYear:2,department:'Bilgisayar',
    applicationStatus:'submitted',emailVerificationStatus:'verified',studentStatusVerification:'verified',
    isOwn:false,total:null,weightedScore:null,classBonus:0,rejectionBonus:0,reviewerCount:0,
    previousRejections:[],portfolioUrl:null,githubUrl:null,githubStatus:null,myScores:{},myNote:''};
  const render=(row,message)=>renderToStaticMarkup(createElement(SelectionCard,{
    slug:'synthetic-event',row,settings,busy:false,message,
    onEvaluate:()=>{},onDecision:()=>{},onDocuments:()=>{},onGithub:()=>{},onDraftChange:()=>{},
  }));
  const parseOptions=(html)=>{
    const match=html.match(/<select[^>]*name="decision"[^>]*>([\s\S]*?)<\/select>/);
    assert.ok(match,'decision select must be rendered');
    return [...match[1].matchAll(/<option([^>]*)>([\s\S]*?)<\/option>/g)].map(([,attrs,label])=>({
      value:attrs.match(/value="([^"]*)"/)?.[1] ?? '',
      selected:/\bselected(?:=""|\b)/.test(attrs),
      disabled:/\bdisabled(?:=""|\b)/.test(attrs),
      label,
    }));
  };
  const cases=[
    {
      name:'submitted unverified',
      row:{...baseRow,applicationStatus:'submitted',emailVerificationStatus:'unverified',studentStatusVerification:'unverified'},
      expected:[
        {value:'',selected:true,disabled:false,label:'Karar seçin'},
        {value:'accepted',selected:false,disabled:true,label:'Kabul et'},
        {value:'waitlisted',selected:false,disabled:true,label:'Yedek'},
        {value:'rejected',selected:false,disabled:false,label:'Reddet'},
      ],
    },
    {
      name:'submitted verified unscored',
      row:{...baseRow,applicationStatus:'submitted',emailVerificationStatus:'verified',studentStatusVerification:'verified'},
      expected:[
        {value:'',selected:true,disabled:false,label:'Karar seçin'},
        {value:'accepted',selected:false,disabled:true,label:'Kabul et'},
        {value:'waitlisted',selected:false,disabled:true,label:'Yedek'},
        {value:'rejected',selected:false,disabled:false,label:'Reddet'},
      ],
    },
    {
      name:'under_review verified',
      row:{...baseRow,applicationStatus:'under_review',total:80,weightedScore:80,reviewerCount:1},
      expected:[
        {value:'',selected:true,disabled:false,label:'Karar seçin'},
        {value:'accepted',selected:false,disabled:false,label:'Kabul et'},
        {value:'waitlisted',selected:false,disabled:false,label:'Yedek'},
        {value:'rejected',selected:false,disabled:false,label:'Reddet'},
      ],
    },
    {
      name:'waitlisted verified',
      row:{...baseRow,applicationStatus:'waitlisted',total:80,weightedScore:80,reviewerCount:1},
      expected:[
        {value:'',selected:true,disabled:false,label:'Karar seçin'},
        {value:'accepted',selected:false,disabled:false,label:'Yedeği davet et'},
        {value:'rejected',selected:false,disabled:false,label:'Reddet'},
      ],
    },
  ];
  for(const c of cases) {
    assert.deepEqual(parseOptions(render(c.row)),c.expected,c.name);
  }
  const decisionMsgHtml=render(cases[2].row,{error:'Karar hatası',action:'decide'});
  const btnPos=decisionMsgHtml.indexOf('Kararı kaydet');
  const msgPos=decisionMsgHtml.indexOf('Karar hatası');
  assert.ok(btnPos!==-1 && msgPos!==-1 && msgPos>decisionMsgHtml.indexOf('Puanı kaydet'),'decision error must appear in decision form, not above evaluation form');
});

test('SelectionPanel clears only submitted unchanged decision reason',()=>{
  const services=loadServices();
  const clear=services.selectionPanel.clearDecisionDraftReason;
  assert.equal(typeof clear,'function','clearDecisionDraftReason helper must be exported');
  const initial={
    '1':{scores:{general:'80'},note:'Özel not',reason:'Eski gerekçe\nİkinci satır'},
    '2':{scores:{general:'70'},note:'Diğer not',reason:'Diğer gerekçe'},
  };
  const cleared=clear(initial,'1','Eski gerekçe\nİkinci satır');
  assert.equal(cleared['1'].reason,undefined);
  assert.deepEqual(cleared['1'].scores,{general:'80'});
  assert.equal(cleared['1'].note,'Özel not');
  assert.deepEqual(cleared['2'],initial['2']);
  const preserved=clear(initial,'1','Başka metin');
  assert.equal(preserved['1'].reason,'Eski gerekçe\nİkinci satır');
});

test('SelectionPanel real decision flow clears reason and drops stale list/card notices',async()=>{
  // Minimal hook harness that executes the real SelectionPanel component without extra packages.
  const require=createRequire(import.meta.url), Module=require('node:module');
  const swc=require('next/dist/build/swc'), resolve=Module._resolveFilename, load=Module._load;
  const oldTs=Module._extensions['.ts'], oldTsx=Module._extensions['.tsx'], oldCss=Module._extensions['.css'];
  const stateSlots=[]; const refSlots=[]; const effects=[];
  let hookIdx=0; let refIdx=0; let effIdx=0;
  const realReact=require('react');
  const reactStub={
    ...realReact,
    useState(init){
      const i=hookIdx++;
      if(!(i in stateSlots)) stateSlots[i]=typeof init==='function'?init():init;
      const setState=(next)=>{
        stateSlots[i]=typeof next==='function'?next(stateSlots[i]):next;
      };
      return [stateSlots[i],setState];
    },
    useRef(init){
      const i=refIdx++;
      if(!(i in refSlots)) refSlots[i]={current:init};
      return refSlots[i];
    },
    useCallback(fn){return fn;},
    useEffect(fn,deps){
      const i=effIdx++;
      const prev=effects[i];
      const changed=!prev || !deps || deps.length!==prev.deps.length || deps.some((d,k)=>!Object.is(d,prev.deps[k]));
      if(changed) effects[i]={fn,deps,pending:true};
    },
  };
  let PanelComponent;
  const origFetch=globalThis.fetch;
  const origFormData=globalThis.FormData;
  const origDocument=globalThis.document;
  globalThis.document={
    querySelector:()=>null,
    querySelectorAll:()=>[],
  };
  try {
    Module._resolveFilename=function(spec,...args){
      return resolve.call(this,spec.startsWith('@/')?join(root,'src',spec.slice(2)):spec,...args);
    };
    Module._load=function(request,parent,isMain){
      if(request==='react') return reactStub;
      return load.call(this,request,parent,isMain);
    };
    Module._extensions['.ts']=(m,f)=>{
      const {code}=swc.transformSync(readFileSync(f,'utf8'),{jsc:{parser:{syntax:'typescript'},target:'es2022'},module:{type:'commonjs'}});
      m._compile(code,f);
    };
    Module._extensions['.tsx']=(m,f)=>{
      const {code}=swc.transformSync(readFileSync(f,'utf8'),{jsc:{parser:{syntax:'typescript',tsx:true},transform:{react:{runtime:'automatic'}},target:'es2022'},module:{type:'commonjs'}});
      m._compile(code,f);
    };
    Module._extensions['.css']=(m)=>{m.exports=new Proxy({},{get:(_,p)=>String(p)});};
    delete require.cache[join(root,'src/app/components/selection-panel.tsx')];
    PanelComponent=require(join(root,'src/app/components/selection-panel.tsx')).SelectionPanel;
  } finally {
    Module._resolveFilename=resolve; Module._load=load;
    if(oldTs)Module._extensions['.ts']=oldTs; else delete Module._extensions['.ts'];
    if(oldTsx)Module._extensions['.tsx']=oldTsx; else delete Module._extensions['.tsx'];
    if(oldCss)Module._extensions['.css']=oldCss; else delete Module._extensions['.css'];
  }

  const row22={id:'22',fullName:'Synthetic Candidate',category:'Test',classYear:2,department:'Bilgisayar',
    applicationStatus:'waitlisted',emailVerificationStatus:'verified',studentStatusVerification:'verified',
    isOwn:false,total:80,weightedScore:80,classBonus:0,rejectionBonus:0,reviewerCount:1,
    previousRejections:[],portfolioUrl:null,githubUrl:null,githubStatus:null,myScores:{general:80},myNote:''};
  const settings={criteria:[{key:'general',label:'Genel',weight:1}],classPriority:0,rejectionPriority:0,responseDeadline:'2027-01-01T12:00:00.000Z'};
  let currentRows=[row22];
  const postedBodies=[];
  globalThis.FormData=class MockFormData{
    constructor(form){this.data=form._entries ?? [];}
    get(k){const found=this.data.find(([key])=>key===k);return found?found[1]:null;}
    entries(){return this.data[Symbol.iterator]();}
  };
  globalThis.fetch=async(url,init)=>{
    if(init?.method==='POST'){
      const body=JSON.parse(init.body);
      postedBodies.push({url,body});
      return {ok:true,json:async()=>({ok:true})};
    }
    if(String(url).includes('outbox=1')) return {ok:true,json:async()=>({messages:[]})};
    if(String(url).includes('documents=')) return {ok:true,json:async()=>({documents:[]})};
    return {ok:true,json:async()=>({rows:currentRows,count:currentRows.length,settings,criteriaLocked:false,categories:['Test']})};
  };

  function collect(node,out=[]){
    if(!node || typeof node!=='object') return out;
    if(Array.isArray(node)){for(const item of node) collect(item,out);return out;}
    out.push(node);
    if(node.props?.children) collect(node.props.children,out);
    return out;
  }
  async function render(){
    hookIdx=0;refIdx=0;effIdx=0;
    const tree=PanelComponent({slug:'synthetic-event'});
    for(const eff of effects){
      if(eff?.pending){eff.pending=false;eff.fn();}
    }
    await delay(10);
    return tree;
  }
  async function settle(rounds=3){
    let tree;
    for(let i=0;i<rounds;i++) tree=await render();
    return tree;
  }
  function findCard(tree){
    return collect(tree).find(el=>el.props && 'onDecision' in el.props);
  }
  function findListNotice(tree){
    return collect(tree).find(el=>el.props && 'data-selection-list-notice' in el.props);
  }

  try {
    let tree=await settle();
    let card=findCard(tree);
    assert.ok(card,'SelectionCard must be rendered');

    // A: Real decision flow clears draft reason after successful decision.
    card.props.onDraftChange({reason:'Sıra dışı gerekçe'});
    tree=await render();
    card=findCard(tree);
    assert.equal(card.props.draft?.reason,'Sıra dışı gerekçe');

    // Decision removes #22 from current filtered rows.
    currentRows=[];
    card.props.onDecision({
      preventDefault(){},
      currentTarget:{_entries:[['decision','rejected']]},
    });
    tree=await settle();
    assert.equal(postedBodies[0].body.action,'decide');
    assert.equal(postedBodies[0].body.reason,'Sıra dışı gerekçe');
    assert.ok(findListNotice(tree),'listNotice must appear when #22 leaves filtered list');

    // Switch filter back to Tümü containing #22: reason must be cleared AND stale card notice must NOT return.
    const filterForm=collect(tree).find(el=>el.props && el.props.categories && 'onSubmit' in el.props && !('settings' in el.props));
    assert.ok(filterForm,'SelectionFiltersForm must be rendered');
    currentRows=[{...row22,applicationStatus:'rejected'}];
    filterForm.props.onSubmit({preventDefault(){},currentTarget:{_entries:[]}});
    tree=await settle();
    card=findCard(tree);
    assert.equal(card.props.draft?.reason,undefined,'real decision flow must clear draft reason');
    assert.equal(card.props.message,undefined,'stale card notice must not reappear after changing filter back');
    assert.equal(findListNotice(tree),undefined,'listNotice must be cleared on filter change');

    // B: List notice cleared on documents, settings, outbox dispatch, and waitlist invite.
    const triggerRejectOut=async()=>{
      currentRows=[row22];
      filterForm.props.onSubmit({preventDefault(){},currentTarget:{_entries:[['status','waitlisted']]}});
      tree=await settle();
      currentRows=[];
      findCard(tree).props.onDecision({preventDefault(){},currentTarget:{_entries:[['decision','rejected']]}});
      tree=await settle();
      assert.ok(findListNotice(tree),'listNotice should be visible before follow-up action');
    };

    // 1. Settings save clears listNotice.
    await triggerRejectOut();
    const settingsForm=collect(tree).find(el=>el.props && 'settings' in el.props && 'onSubmit' in el.props);
    settingsForm.props.onSubmit({
      preventDefault(){},
      currentTarget:{_entries:[
        ['criteria',JSON.stringify(settings.criteria)],
        ['classPriority','0'],
        ['rejectionPriority','0'],
        ['deadline','2027-01-01T15:00'],
      ]},
    });
    tree=await settle();
    assert.equal(findListNotice(tree),undefined,'listNotice must be cleared after settings save');

    // 2. Local outbox dispatch clears listNotice.
    await triggerRejectOut();
    const dispatchBtn=collect(tree).find(el=>el.type==='button' && el.props?.children==='Yerel teslimi çalıştır');
    dispatchBtn.props.onClick();
    tree=await settle();
    assert.equal(findListNotice(tree),undefined,'listNotice must be cleared after outbox dispatch');

    // 3. Invite next waitlist clears listNotice.
    await triggerRejectOut();
    const inviteForm=collect(tree).find(el=>el.type==='form' && typeof el.props?.onSubmit==='function');
    inviteForm.props.onSubmit({preventDefault(){},currentTarget:{_entries:[['category','Test']]}});
    tree=await settle();
    assert.equal(findListNotice(tree),undefined,'listNotice must be cleared after waitlist invite');

    // 4. Documents fetch clears listNotice (keep a second card #23 visible while #22 leaves).
    const row23={...row22,id:'23',fullName:'Other Candidate'};
    currentRows=[row22,row23];
    filterForm.props.onSubmit({preventDefault(){},currentTarget:{_entries:[['status','waitlisted']]}});
    tree=await settle();
    currentRows=[row23];
    findCard(tree).props.onDecision({preventDefault(){},currentTarget:{_entries:[['decision','rejected']]}});
    tree=await settle();
    assert.ok(findListNotice(tree),'listNotice should be visible before documents fetch');
    findCard(tree).props.onDocuments();
    tree=await settle();
    assert.equal(findListNotice(tree),undefined,'listNotice must be cleared after documents fetch');
  } finally {
    globalThis.fetch=origFetch;
    globalThis.FormData=origFormData;
    if(origDocument===undefined) delete globalThis.document;
    else globalThis.document=origDocument;
  }
});

test('SelectionCard exposes focus targets, accessible feedback, and reduced-motion error scroll',()=>{
  const services=loadServices();
  const { SelectionCard } = services.selectionView;
  const settings={criteria:[{key:'general',label:'Genel',weight:1}],classPriority:0,rejectionPriority:0,responseDeadline:'2027-01-01T12:00:00.000Z'};
  const row={id:'1',fullName:'Synthetic Candidate',category:'Test',classYear:2,department:'Bilgisayar',
    applicationStatus:'under_review',emailVerificationStatus:'verified',studentStatusVerification:'verified',
    isOwn:false,total:80,weightedScore:80,classBonus:0,rejectionBonus:0,reviewerCount:1,
    previousRejections:[],portfolioUrl:null,githubUrl:null,githubStatus:null,myScores:{},myNote:''};
  const html=renderToStaticMarkup(createElement(SelectionCard,{
    slug:'synthetic-event',row,settings,busy:false,message:{notice:'İşlem kaydedildi.',action:'decide'},
    onEvaluate:()=>{},onDecision:()=>{},onDocuments:()=>{},onGithub:()=>{},onDraftChange:()=>{},
  }));
  assert.match(html,/data-selection-focus="documents"/);
  assert.match(html,/data-selection-focus="github"/);
  assert.match(html,/data-selection-focus="decide"/);
  assert.match(html,/data-selection-card-feedback="decide"[^>]*>İşlem kaydedildi\.</);

  // Accepted card hides decision form but keeps focusable fallback result message.
  const acceptedHtml=renderToStaticMarkup(createElement(SelectionCard,{
    slug:'synthetic-event',row:{...row,applicationStatus:'accepted'},settings,busy:false,
    message:{notice:'İşlem kaydedildi.',action:'decide'},
    onEvaluate:()=>{},onDecision:()=>{},onDocuments:()=>{},onGithub:()=>{},onDraftChange:()=>{},
  }));
  assert.doesNotMatch(acceptedHtml,/data-selection-focus="decide"/);
  assert.match(acceptedHtml,/tabindex="-1"[^>]*data-selection-card-feedback="decide"/i);

  const viewSrc=readFileSync(join(root,'src/app/components/selection-view.tsx'),'utf8');
  assert.match(viewSrc,/getBoundingClientRect\(\)/);
  assert.match(viewSrc,/prefers-reduced-motion: reduce/);
  assert.match(viewSrc,/scrollIntoView\(\{behavior:reduced\?'auto':'smooth',block:'nearest'\}\)/);
});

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
  await t.test('submitted unverified applications allow rejection but block scoring and selection',async()=>{
    const e=await event('submitted-gates'), id=await application(e,outsider,'submitted-gates',false,'submitted');
    await pool.query("UPDATE event_applications SET email_verification_status='unverified',verified_email_address=NULL,email_verified_at=NULL WHERE id=$1",[id]);
    const score=await action(e,org,{action:'evaluate',id,scores:{general:80},note:'Synthetic'});
    const waitlist=await decide(e,id,'waitlisted');
    const accept=await decide(e,id,'accepted','Synthetic acceptance');
    for(const r of [score,waitlist,accept]) {
      assert.equal(r.status,409);
      assert.match(r.json.error.message,/doğrulanmalı|doğrulanmalıdır/i);
    }
    assert.equal((await pool.query('SELECT application_status FROM event_applications WHERE id=$1',[id])).rows[0].application_status,'submitted');
    ok(await decide(e,id,'rejected','Synthetic rejection'));
    assert.equal((await pool.query('SELECT application_status FROM event_applications WHERE id=$1',[id])).rows[0].application_status,'rejected');
    for(const [suffix,status] of [['review','under_review'],['waitlisted','waitlisted']]) {
      const eligible=await application(e,suffix==='review'?a:b,'gate-'+suffix,false,status);
      assert.equal((await action(e,org,{action:'evaluate',id:eligible,scores:{general:71},note:'Synthetic review'})).status,200);
    }
  });
  await t.test('submitted verified unscored applications require scoring before acceptance or waitlist',async()=>{
    const e=await event('submitted-verified-gates');
    const rejectId=await application(e,outsider,'ver-reject',false,'submitted');
    await pool.query("UPDATE event_applications SET application_status='submitted',email_verification_status='verified',verified_email_address=university_email,email_verified_at=clock_timestamp(),student_status_verification='verified',student_status_reviewed_at=clock_timestamp() WHERE id=$1",[rejectId]);
    for(const decision of ['accepted','waitlisted']) {
      const blocked=await decide(e,rejectId,decision);
      assert.equal(blocked.status,409);
      assert.match(blocked.json.error.message,/önce adayı puanlayın/i);
    }
    assert.equal((await pool.query('SELECT application_status FROM event_applications WHERE id=$1',[rejectId])).rows[0].application_status,'submitted');
    ok(await decide(e,rejectId,'rejected','Synthetic verified unscored rejection'));
    assert.equal((await pool.query('SELECT application_status FROM event_applications WHERE id=$1',[rejectId])).rows[0].application_status,'rejected');
    const scoreId=await application(e,a,'ver-score',true,'submitted');
    for(const decision of ['accepted','waitlisted']) {
      const blocked=await decide(e,scoreId,decision);
      assert.equal(blocked.status,409);
      assert.match(blocked.json.error.message,/önce adayı puanlayın/i);
    }
    ok(await action(e,org,{action:'evaluate',id:scoreId,scores:{general:82},note:'Verified scoring'}));
    assert.equal((await pool.query('SELECT application_status FROM event_applications WHERE id=$1',[scoreId])).rows[0].application_status,'under_review');
  });
  await t.test('equal selection scores use numeric application ids in lists, invitations, and CSV',async()=>{
    const e=await event('numeric-order',2);
    const sequence=(await pool.query("SELECT pg_get_serial_sequence('event_applications','id') AS name")).rows[0].name;
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM event_applications WHERE id IN (99,100)')).rows[0].n,0);
    await pool.query('SELECT setval($1::regclass,98,true)',[sequence]);
    const first=await application(e,a,'numeric-99'), secondApplicant=await application(e,b,'numeric-100');
    assert.deepEqual([first,secondApplicant],['99','100']);
    await pool.query("UPDATE event_applications SET full_name='Synthetic tie' WHERE id=ANY($1::bigint[])",[[first,secondApplicant]]);
    for(const id of [first,secondApplicant]) ok(await action(e,org,{action:'evaluate',id,scores:{general:80},note:'Synthetic tie'}));
    for(const sort of ['score','name','department']) assert.deepEqual(ok(await list(e,org,'?sort='+sort)).rows.map(r=>r.id),[first,secondApplicant]);
    ok(await decide(e,first,'waitlisted')); ok(await decide(e,secondApplicant,'waitlisted'));
    const before=await req(e.path+'/export',org);
    assert.ok(before.text.indexOf('"99"')<before.text.indexOf('"100"'));
    ok(await action(e,second,{action:'invite_next',category:'Test'}));
    assert.equal((await pool.query('SELECT application_status FROM event_applications WHERE id=$1',[first])).rows[0].application_status,'accepted');
    assert.equal((await pool.query('SELECT application_status FROM event_applications WHERE id=$1',[secondApplicant])).rows[0].application_status,'waitlisted');
    const after=await req(e.path+'/export',org);
    assert.ok(after.text.indexOf('"99"')<after.text.indexOf('"100"'));
  });
  await t.test('CSV formula protection survives comma and semicolon parsing and preserves cell contents',async()=>{
    const parse=(source,delimiter)=>{
      const rows=[];let row=[],cell='',quoted=false,started=false;
      for(let i=0;i<source.length;i++) {
        const ch=source[i];
        if(quoted) {
          if(ch==='"'&&source[i+1]==='"'){cell+='"';i++;}
          else if(ch==='"')quoted=false;
          else cell+=ch;
        } else if(ch==='"'&&!started){quoted=true;started=true;}
        else if(ch===delimiter){row.push(cell);cell='';started=false;}
        else if(ch==='\r'||ch==='\n') {
          if(ch==='\r'&&source[i+1]==='\n')i++;
          row.push(cell);rows.push(row);row=[];cell='';started=false;
        } else {cell+=ch;started=true;}
      }
      if(cell!==''||row.length){row.push(cell);rows.push(row);}
      return rows;
    };
    const assertNoFormulaCells=(text,label)=>{
      for(const delimiter of [';',',']) {
        for(const row of parse(text,delimiter)) {
          for(const cell of row) {
            assert.doesNotMatch(cell,/^[\s\u0000-\u001f\u007f-\u009f]*[=+@-]/,`${label} (${delimiter}): ${JSON.stringify(cell)}`);
          }
        }
      }
      // Also parse unescaped cell contents by both delimiters (Excel/Calc split after quote stripping).
      for(const row of parse(text,';')) {
        for(const cell of row) {
          for(const delimiter of [';',',']) {
            for(const innerRow of parse(cell,delimiter)) {
              for(const innerCell of innerRow) {
                assert.doesNotMatch(innerCell,/^[\s\u0000-\u001f\u007f-\u009f]*[=+@-]/,`${label} inner (${delimiter}): ${JSON.stringify(innerCell)}`);
              }
            }
          }
        }
      }
    };
    const e=await event('csv-dialects',4), names=['ad;=1+1;son "tırnak"','ad,=1+1','=TOPLA(1;2)','ad\r\n=1+1\r\nson'];
    const ids=[];
    for(let i=0;i<names.length;i++) ids.push(await application(e,[a,b,second,outsider][i],'csv-safe-'+i));
    await pool.query('UPDATE event_applications SET full_name=$2 WHERE id=$1',[ids[0],names[0]]);
    await pool.query('UPDATE event_applications SET full_name=$2 WHERE id=$1',[ids[1],names[1]]);
    await pool.query('UPDATE event_applications SET full_name=$2 WHERE id=$1',[ids[2],names[2]]);
    await pool.query('UPDATE event_applications SET full_name=$2 WHERE id=$1',[ids[3],names[3]]);
    for(const id of ids) ok(await decide(e,id,'waitlisted'));
    const response=await req(e.path+'/export',org);
    const raw=await fetch(base+e.path+'/export',{headers:{origin:base,cookie:org.cookie}});
    const rawText=new TextDecoder('utf-8',{ignoreBOM:true}).decode(await raw.arrayBuffer());
    assert.equal(response.status,200); assert.ok(rawText.startsWith('\uFEFF'));
    assert.deepEqual(parse(rawText,';').slice(1).map(row=>row[1]),[
      "ad;'=1+1;son \"tırnak\"","ad,'=1+1","'=TOPLA(1;2)","ad\r\n'=1+1\r\nson"]);
    const rows=parse(rawText,';');
    assertNoFormulaCells(rawText,'csv-dialects export');
    const commaText=rows.map(row=>row.map(cell=>services.selection.csvCell(cell)).join(',')).join('\r\n');
    const commaRows=parse(commaText,',');
    assert.deepEqual(commaRows.map(row=>row[1]),rows.map(row=>row[1]));
    assertNoFormulaCells(commaText,'csv-dialects comma');
    const quoteBatches=[
      ['ad," =1+1','ad,"=1+1','ad,""=1+1','ad, "=1+1'],
      ['ad," "=1+1','ad;"=1+1;son','=2+2','ad\r\n" =1+1'],
      ['ad, \x01"\x02 =1+1','ad,"\t=1+1','Ayşe Yılmaz-Demir','ad\n" +2'],
    ];
    for(let batchIndex=0;batchIndex<quoteBatches.length;batchIndex++) {
      const qe=await event('csv-quotes-'+batchIndex,4);
      const batch=quoteBatches[batchIndex];
      const qids=[];
      for(let i=0;i<batch.length;i++) {
        const qid=await application(qe,[a,b,second,outsider][i],'csv-q-'+batchIndex+'-'+i);
        await pool.query('UPDATE event_applications SET full_name=$2 WHERE id=$1',[qid,batch[i]]);
        qids.push(qid);
        ok(await decide(qe,qid,'waitlisted'));
      }
      const qraw=await fetch(base+qe.path+'/export',{headers:{origin:base,cookie:org.cookie}});
      assert.equal(qraw.status,200);
      const qText=new TextDecoder('utf-8',{ignoreBOM:true}).decode(await qraw.arrayBuffer());
      assert.ok(qText.startsWith('\uFEFF'));
      assertNoFormulaCells(qText,'csv-quotes-'+batchIndex);
      if(batch.includes('Ayşe Yılmaz-Demir')) {
        assert.ok(parse(qText,';').slice(1).map(row=>row[1]).includes('Ayşe Yılmaz-Demir'));
      }
    }
    assert.ok(response.text.includes('tırnak'));
    assert.ok(!response.text.includes('private'));
  });
  await t.test('previous rejection bonus excludes future and draft events',async()=>{
    const current=await event('rejection-current');
    await pool.query("UPDATE events SET event_date='2026-10-20' WHERE id=$1",[current.id]);
    const older=await event('rejection-older'); await pool.query("UPDATE events SET event_date='2026-10-10' WHERE id=$1",[older.id]);
    const future=await event('rejection-future'); await pool.query("UPDATE events SET event_date='2026-10-30' WHERE id=$1",[future.id]);
    const draft=await event('rejection-draft'); await pool.query("UPDATE events SET event_date='2026-10-01',status='draft' WHERE id=$1",[draft.id]);
    await pool.query("DELETE FROM event_memberships WHERE event_id=$1 AND user_id=ANY($2::text[])",[draft.id,[org.id,second.id]]);
    await pool.query("INSERT INTO event_memberships(event_id,user_id,role_code,assigned_by) VALUES($1,$2,'organizer',$2)",[draft.id,outsider.id]);
    await application(older,a,'prior-older',true,'rejected',1,'SYN_prior');
    await application(future,a,'prior-future',true,'rejected',1,'SYN_prior');
    await application(draft,a,'prior-draft',true,'rejected',1,'SYN_prior');
    const currentId=await application(current,a,'prior-current',true,'under_review',1,'SYN_prior');
    const row=ok(await list(current)).rows.find(r=>r.id===currentId);
    assert.deepEqual(row.previousRejections.map(item=>item.name),['selection-rejection-older-'+run]);
    assert.ok(!JSON.stringify(row.previousRejections).includes('rejection-future'));
    assert.ok(!JSON.stringify(row.previousRejections).includes('rejection-draft'));
  });
  await t.test('selection text and date validation returns 400 for NUL, lone surrogates, and expanded years',async()=>{
    const e=await event('invalid-inputs'), id=await application(e,a,'invalid-inputs');
    const status=await list(e,org,'?status=%00'); assert.equal(status.status,400);
    assert.equal((await list(e,org,'?category=%00')).status,400);
    const principal={userId:org.id,accountStatus:'active',globalRoles:[],eventMemberships:[
      {eventId:e.id,roleCode:'organizer',status:'active'}]};
    for(const filterKey of ['status','category','department','verification','previousRejection','sort']) {
      await assert.rejects(
        ()=>services.selection.getSelection(principal,e.slug,{[filterKey]:'\ud800'}),
        (err)=>err?.code==='VALIDATION_ERROR',
        filterKey
      );
    }
    assert.equal((await action(e,org,{action:'evaluate',id,scores:{general:50},note:'bad\0note'})).status,400);
    assert.equal((await action(e,org,{action:'evaluate',id,scores:{general:50},note:'bad\ud800note'})).status,400);
    assert.equal((await action(e,org,{action:'evaluate',id,scores:{general:50},note:'bad\udc00note'})).status,400);
    assert.equal((await decide(e,id,'rejected','bad\0reason')).status,400);
    assert.equal((await decide(e,id,'rejected','bad\ud800reason')).status,400);
    const settings=ok(await list(e)).settings;
    assert.equal((await action(e,org,{action:'settings',settings:{...settings,criteria:[{key:'general',label:'bad\0criterion',weight:1}]}})).status,400);
    assert.equal((await action(e,org,{action:'settings',settings:{...settings,criteria:[{key:'general',label:'bad\ud800criterion',weight:1}]}})).status,400);
    assert.equal((await action(e,org,{action:'invite_next',category:'bad\0category'})).status,400);
    assert.equal((await action(e,org,{action:'invite_next',category:'bad\ud800category'})).status,400);
    assert.equal((await action(e,org,{action:'settings',settings:{...settings,responseDeadline:'+200000-01-01T00:00:00.000Z'}})).status,400);
    assert.equal((await action(e,org,{action:'settings',settings:{...settings,responseDeadline:'9999-12-31T23:59-12:00'}})).status,400);
    assert.equal((await action(e,org,{action:'settings',settings:{...settings,responseDeadline:'1900-01-01T00:00+14:00'}})).status,400);
    ok(await action(e,org,{action:'evaluate',id,scores:{general:55},note:'Valid emoji 😀 note'}));
  });
  await t.test('selection application identifiers remain scoped to their event',async()=>{
    const source=await event('boundary-source'), target=await event('boundary-target');
    const id=await application(target,a,'boundary-application');
    const response=await action(source,org,{action:'evaluate',id,scores:{general:90},note:'Cross event'});
    assert.equal(response.status,404);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM application_evaluations WHERE application_id=$1',[id])).rows[0].n,0);
  });
  await t.test('own applications cannot be reviewed, decided or checked by their owner',async()=>{
    const e=await event('self',3), id=await application(e,org,'self');
    const identity=(await pool.query(`SELECT full_name AS "fullName",student_number AS "studentNumber",
      faculty,department,class_year AS "classYear" FROM event_applications WHERE id=$1`,[id])).rows[0];
    const name=(await import('node:crypto')).randomUUID().replaceAll('-','')+'.pdf';
    const doc=(await pool.query(`INSERT INTO application_documents(application_id,event_id,owner_user_id,
      document_kind,original_filename,safe_storage_name,storage_relative_path,storage_zone,declared_mime_type,
      detected_mime_type,byte_size,sha256,scan_status)
      VALUES($1,$2,$3,'student_certificate','synthetic.pdf',$4,$5,'private_clean',
        'application/pdf','application/pdf',10,$6,'clean') RETURNING id::text`,
      [id,e.id,org.id,name,'clean/'+name,'a'.repeat(64)])).rows[0].id;
    const reviewPath='/api/organizer/events/'+e.slug+'/applications/'+id+'/student-status';
    const attempts=[];
    for(const admin of [false,true]) {
      if(admin) {
        await pool.query("INSERT INTO user_global_roles(user_id,role_code) VALUES($1,'system_admin')",[org.id]);
      }
      await pool.query("UPDATE event_applications SET application_status='under_review' WHERE id=$1",[id]);
      const actor=org;
      for(const body of [{action:'evaluate',id,scores:{general:88},note:'Synthetic note'},
        {action:'github',id},{action:'decide',id,decision:'waitlisted'},
        {action:'decide',id,decision:'rejected'},{action:'decide',id,decision:'accepted',reason:'Synthetic'}]) {
        await pool.query("UPDATE event_applications SET application_status='under_review' WHERE id=$1",[id]);
        attempts.push((await action(e,actor,body)).status);
      }
      attempts.push((await req(reviewPath,actor,{decision:'verified',documentId:doc,identity},'PATCH')).status);
      if(admin)await pool.query('DELETE FROM user_global_roles WHERE user_id=$1',[org.id]);
    }
    await pool.query("UPDATE event_applications SET application_status='under_review' WHERE id=$1",[id]);
    ok(await action(e,second,{action:'evaluate',id,scores:{general:77},note:'Other note'}));
    ok(await req(reviewPath,second,{decision:'verified',documentId:doc,identity},'PATCH'));
    ok(await action(e,second,{action:'decide',id,decision:'waitlisted'}));
    const row=ok(await list(e,org)).rows.find(r=>r.id===id);
    const csv=await req(e.path+'/export',org);
    const invite=await action(e,org,{action:'invite_next',category:'Test'});
    assert.deepEqual(attempts,Array(12).fill(403));
    assert.equal(row.total,null); assert.equal(row.weightedScore,null);
    assert.deepEqual(row.myScores,{}); assert.equal(row.myNote,'');
    assert.ok(csv.text.includes('"waitlisted";""'));
    assert.equal(invite.status,403);
    ok(await action(e,second,{action:'invite_next',category:'Test'}));
  });
  await t.test('next waitlisted applicant cannot invite themselves',async()=>{
    const e=await event('self-next'), id=await application(e,org,'self-next',true,'waitlisted');
    const own=await action(e,org,{action:'invite_next',category:'Test'});
    assert.equal(own.status,403);
    ok(await action(e,second,{action:'invite_next',category:'Test'}));
    assert.equal((await pool.query('SELECT application_status FROM event_applications WHERE id=$1',[id])).rows[0].application_status,'accepted');
  });
  await t.test('criteria keys freeze after evaluation; weights can be zero and first review races edits',async()=>{
    const e=await event('criteria'), id=await application(e,a,'criteria');
    const initial=ok(await list(e)).settings;
    ok(await action(e,org,{action:'settings',settings:initial}));
    ok(await action(e,org,{action:'evaluate',id,scores:{general:88}}));
    const settings=criteria=>action(e,org,{action:'settings',settings:{...initial,criteria}});
    const add=await settings([...initial.criteria,{key:'extra',label:'Extra',weight:1}]);
    const remove=await settings([{key:'extra',label:'Extra',weight:1}]);
    const rename=await settings([{key:'general',label:'Updated',weight:2}]);
    assert.deepEqual([add.status,remove.status,rename.status],[409,409,200]);
    const zero=await settings([{key:'general',label:'Updated',weight:0}]);
    assert.equal(zero.status,400);
    const multi=await event('zero');
    const zeroSettings={...initial,criteria:[{key:'general',label:'General',weight:1},{key:'extra',label:'Extra',weight:0}]};
    ok(await action(multi,org,{action:'settings',settings:zeroSettings}));
    const multiApp=await application(multi,b,'zero-weight');
    ok(await action(multi,org,{action:'evaluate',id:multiApp,scores:{general:88,extra:0}}));
    assert.equal(ok(await list(multi)).rows[0].total,88);
    ok(await action(multi,org,{action:'settings',settings:{...zeroSettings,
      criteria:[{key:'general',label:'General',weight:1},{key:'extra',label:'Extra',weight:1}]}}));
    assert.equal(ok(await list(multi)).rows[0].total,44);
    for(let i=0;i<20;i++) {
      const race=await event('criteria-race'+i), app=await application(race,a,'criteria-race'+i);
      const [score,change]=await Promise.all([
        action(race,org,{action:'evaluate',id:app,scores:{general:88}}),
        action(race,org,{action:'settings',settings:{...initial,criteria:[...initial.criteria,{key:'extra',label:'Extra',weight:1}]}})
      ]);
      assert.ok((score.status===200 && change.status===409)||(score.status===400 && change.status===200));
      const current=ok(await list(race));
      if(score.status===200)assert.equal(current.rows[0].total,88);
    }
  });
  await t.test('hidden events match missing events except for their applicants',async()=>{
    const e=await event('hidden');
    await pool.query("UPDATE events SET status='draft' WHERE id=$1",[e.id]);
    await application(e,a,'hidden');
    const path='/api/events/'+e.slug+'/participation', missing='/api/events/synthetic-missing/participation';
    const hidden=await req(path,outsider), absent=await req(missing,outsider);
    const page=await req('/events/'+e.slug+'/participation',outsider);
    const missingPage=await req('/events/synthetic-missing/participation',outsider);
    assert.equal(hidden.status,404); assert.deepEqual(hidden.json,absent.json);
    assert.equal(page.status,404); assert.equal(page.status,missingPage.status);
    assert.equal((await req(path)).status,401);
    assert.equal((await req(path,a)).status,200);
    assert.equal((await req('/events/'+e.slug+'/participation',a)).status,200);
    ok(await action(e,org,{action:'decide',id:(await pool.query(
      'SELECT id::text FROM event_applications WHERE event_id=$1',[e.id])).rows[0].id,decision:'accepted',reason:'Synthetic'}));
    const invitation=ok(await req(path,a)).invitation;
    ok(await req(path,a,{code:invitation.code,decision:'confirm'}));
    await pool.query("UPDATE events SET status='published',settings=jsonb_set(settings,'{visibility,public}','false') WHERE id=$1",[e.id]);
    assert.deepEqual((await req(path,outsider)).json,absent.json);
    assert.equal((await req('/events/'+e.slug+'/participation',outsider)).status,404);
  });
  await t.test('acceptance message renders the next Istanbul day',async()=>{
    const e=await event('deadline'), id=await application(e,a,'deadline');
    const deadline=new Date(Date.now()+86400000*3);deadline.setUTCHours(21,30,0,0);
    const settings=ok(await list(e)).settings;
    ok(await action(e,org,{action:'settings',settings:{...settings,responseDeadline:deadline.toISOString()}}));
    ok(await action(e,org,{action:'decide',id,decision:'accepted',reason:'Synthetic'}));
    const body=(await pool.query('SELECT body_text FROM email_outbox WHERE application_id=$1',[id])).rows[0].body_text;
    const expected=new Intl.DateTimeFormat('tr-TR',{day:'numeric',month:'long',year:'numeric',timeZone:'Europe/Istanbul'}).format(deadline);
    assert.ok(body.includes(expected+' 00.30 (Türkiye saati)'));
    assert.ok(!body.includes(deadline.toISOString()));
  });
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
      const revision=async()=>{
        const {event:current}=ok(await req('/api/organizer/events/'+e.slug,org));
        assert.match(current.revision,/^[a-f0-9]{64}$/); return current.revision;
      };
      const expectedRevision=await revision();
      const [accept,edit]=await Promise.all([decide(e,id),
        req('/api/organizer/events/'+e.slug,org,{...payload,expectedRevision},'PATCH')]);
      assert.deepEqual([accept.status,edit.status].sort(),[200,409]);
      const state=(await pool.query(`SELECT (settings->'categories'->0->>'capacity')::int capacity,
        (SELECT count(*)::int FROM participation_invitations WHERE event_id=$1 AND status='pending') used
        FROM events WHERE id=$1`,[e.id])).rows[0];
      assert.ok(state.used<=state.capacity);
      for(const categories of [[],[{name:'Renamed',capacity:1}]]) {
        // Use the current revision so the 409 comes from the category rule, not from a stale save.
        const r=await req('/api/organizer/events/'+e.slug,org,
          {...payload,expectedRevision:await revision(),settings:{...e.settings,categories}},'PATCH');
        assert.equal(r.status,409);
        assert.match(JSON.stringify(r),/Başvurusu olan kategori/);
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
