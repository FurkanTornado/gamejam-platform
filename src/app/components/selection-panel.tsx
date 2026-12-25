'use client';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { ApplicationDocumentMetadata } from '@/lib/applications/types';
import type { SelectionRow, SelectionSettings } from '@/lib/selection/selection-types';
import { CategorySelect, SelectionCard, SelectionFiltersForm, SelectionSettingsForm } from './selection-view';
import { fromIstanbulLocalInput } from '@/lib/selection/selection-time';
import { selectionLabel } from '@/lib/selection/selection-labels';
import styles from './selection.module.css';
type Result = { rows:SelectionRow[]; count:number; settings:SelectionSettings; criteriaLocked:boolean; categories:string[] };
type Message = {id:string;applicationId:string;type:string;status:string;attempts:number};
export type CardDraft = {scores?:Record<string,string>;note?:string;reason?:string};
export type CardAction = 'documents' | 'github' | 'evaluate' | 'decide';
export type CardMessage = {notice?:string;error?:string;action?:CardAction};
export function clearDecisionDraftReason(
  drafts: Record<string, CardDraft>,
  cardId: string,
  submittedReason: string,
): Record<string, CardDraft> {
  const current = drafts[cardId];
  if (!current || current.reason !== submittedReason) return drafts;
  const { reason: _removed, ...rest } = current;
  return { ...drafts, [cardId]: rest };
}
export function SelectionPanel({slug}:{slug:string}) {
  const endpoint = '/api/organizer/events/'+encodeURIComponent(slug)+'/selection';
  const [result,setResult] = useState<Result>();
  const [messages,setMessages] = useState<Message[]>([]);
  const [filters,setFilters] = useState('');
  const [page,setPage] = useState(1);
  const [revision,setRevision] = useState(0);
  const [drafts,setDrafts] = useState<Record<string,CardDraft>>({});
  const [cardMessages,setCardMessages] = useState<Record<string,CardMessage>>({});
  const [settingsVersion,setSettingsVersion] = useState(0);
  const resetAfterLoad = useRef<{settings?:boolean}>({});
  const [docs,setDocs] = useState<Record<string,ApplicationDocumentMetadata[]>>({});
  const [busy,setBusy] = useState(false);
  const [loading,setLoading] = useState(true);
  const [notice,setNotice] = useState('');
  const [listNotice,setListNotice] = useState('');
  const [error,setError] = useState('');
  const requestLock = useRef(false);
  const pendingFocus = useRef<{cardId:string;action:string}|null>(null);
  const lastCardNotice = useRef<{cardId:string;text:string}|null>(null);
  const focusListNotice = useRef(false);
  useEffect(()=>{
    if(busy) return;
    if(focusListNotice.current) {
      focusListNotice.current=false;
      pendingFocus.current=null;
      document.querySelector<HTMLElement>('[data-selection-list-notice]')?.focus();
      return;
    }
    if(!pendingFocus.current) return;
    const {cardId,action}=pendingFocus.current;
    pendingFocus.current=null;
    const card=[...document.querySelectorAll<HTMLElement>('[data-selection-card]')]
      .find(item=>item.dataset.selectionCard===cardId);
    card?.querySelector<HTMLElement>('[data-selection-focus="'+action+'"]')?.focus();
  },[busy,result,listNotice]);
  useEffect(()=>{
    let active = true;
    setLoading(true);
    const query = new URLSearchParams(filters); query.set('page',String(page));
    Promise.all([fetch(endpoint+'?'+query,{cache:'no-store'}),fetch(endpoint+'?outbox=1',{cache:'no-store'})])
      .then(async ([a,b])=>{
        if (!a.ok || !b.ok) throw new Error('Liste yüklenemedi.');
        const [r,m] = await Promise.all([a.json(),b.json()]);
        if (active) {
          setResult(r);setMessages(m.messages);
          const pending=lastCardNotice.current;
          if(pending) {
            if(!r.rows.some((row:SelectionRow)=>row.id===pending.cardId)) {
              setListNotice(pending.text);
              focusListNotice.current=true;
            } else {
              setListNotice('');
            }
            lastCardNotice.current=null;
          }
          const reset=resetAfterLoad.current;
          if(reset.settings) setSettingsVersion(n=>n+1);
          resetAfterLoad.current={};
        }
      }).catch(e=>{if(active)setError(e.message);}).finally(()=>{if(active)setLoading(false);});
    return ()=>{active=false;};
  },[endpoint,filters,page,revision]);
  const post = useCallback(async (body:unknown, url=endpoint, cardId?:string)=>{
    if(requestLock.current) return;
    requestLock.current=true;
    const actionName=(body as {action?:string}).action;
    const cardAction=(actionName==='github'||actionName==='evaluate'||actionName==='decide') ? actionName : undefined;
    const submittedReason=actionName==='decide' && typeof (body as {reason?:unknown}).reason==='string'
      ? (body as {reason:string}).reason : '';
    setBusy(true);
    if(cardId) { setCardMessages(old=>({...old,[cardId]:{}})); lastCardNotice.current=null; setListNotice(''); }
    else {setError('');setNotice('');}
    try {
      const response = await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error?.message ?? 'İşlem başarısız.');
      if(actionName==='settings') resetAfterLoad.current={settings:true};
      if(actionName==='decide' && cardId) {
        setDrafts(old=>clearDecisionDraftReason(old,cardId,submittedReason));
      }
      const msg=payload.status ? 'Kontrol sonucu: '+selectionLabel(payload.status) : 'İşlem kaydedildi.';
      if(cardId) {
        setCardMessages(old=>({...old,[cardId]:{notice:msg,action:cardAction}}));
        lastCardNotice.current={cardId,text:'#'+cardId+' · '+msg};
      } else setNotice(msg);
      setRevision(n=>n+1);
    } catch(e) {
      const err=e instanceof Error ? e.message : 'Bağlantı hatası.';
      if(cardId) setCardMessages(old=>({...old,[cardId]:{error:err,action:cardAction}})); else setError(err);
    }
    finally {
      if(cardId && actionName) pendingFocus.current={cardId,action:actionName};
      setBusy(false);
      requestLock.current=false;
    }
  },[endpoint]);
  function changeDraft(id:string,patch:CardDraft) {
    setDrafts(old=>{
      const current=old[id]??{};
      return {...old,[id]:{...current,...patch,
        ...(patch.scores?{scores:{...current.scores,...patch.scores}}:{})}};
    });
  }
  function settingsSubmit(e:FormEvent<HTMLFormElement>) {
    e.preventDefault(); const f=new FormData(e.currentTarget);
    try { void post({action:'settings',settings:{criteria:JSON.parse(String(f.get('criteria'))),
      classPriority:Number(f.get('classPriority')),rejectionPriority:Number(f.get('rejectionPriority')),
      responseDeadline:fromIstanbulLocalInput(String(f.get('deadline') ?? ''))}}); }
    catch { setError('Ölçüt veya tarih geçersiz.'); }
  }
  function filterSubmit(e:FormEvent<HTMLFormElement>) {
    e.preventDefault(); const f=new FormData(e.currentTarget);
    setListNotice('');
    setFilters(new URLSearchParams(Array.from(f.entries()).filter(([,v])=>String(v)!=='').map(([k,v])=>[k,String(v)])).toString());
    setPage(1);setRevision(n=>n+1);
  }
  async function documents(id:string) {
    setCardMessages(old=>({...old,[id]:{}}));
    try {
      const r=await fetch(endpoint+'?documents='+id,{cache:'no-store'});
      if(!r.ok) throw new Error('Belgeler yüklenemedi.');
      const data=await r.json();setDocs(old=>({...old,[id]:data.documents}));
      setCardMessages(old=>({...old,[id]:{notice:'Belgeler yüklendi.',action:'documents'}}));
    } catch(e) { setCardMessages(old=>({...old,[id]:{error:e instanceof Error?e.message:'Bağlantı hatası.',action:'documents'}})); }
  }
  return <section className={'management-panel '+styles.panel}>
    <h1>Aday değerlendirme ve kabul</h1>
    <p role="status">{loading?'Yükleniyor…':notice}</p>{error && <p role="alert">{error}</p>}
    {result && <>
      <SelectionSettingsForm key={settingsVersion} settings={result.settings} onSubmit={settingsSubmit} busy={busy} criteriaLocked={result.criteriaLocked}/>
      <SelectionFiltersForm onSubmit={filterSubmit} categories={result.categories}/>
      {listNotice && <p className={styles.cardFeedback} role="status" tabIndex={-1} data-selection-list-notice>{listNotice}</p>}
      {!loading && result.rows.length===0 && <p>Başvuru bulunamadı.</p>}
      {result.rows.map(row=><SelectionCard key={row.id} slug={slug} row={row} settings={result.settings}
        documents={docs[row.id]} busy={busy} onDocuments={()=>void documents(row.id)}
        draft={drafts[row.id]} message={cardMessages[row.id]} onDraftChange={patch=>changeDraft(row.id,patch)}
        onGithub={()=>void post({action:'github',id:row.id},endpoint,row.id)}
        onEvaluate={e=>{e.preventDefault();const f=new FormData(e.currentTarget);
          const scores=Object.fromEntries(result.settings.criteria.map(c=>[c.key,Number(f.get(c.key))]));
          void post({action:'evaluate',id:row.id,scores,note:f.get('note')},endpoint,row.id);}}
        onDecision={e=>{e.preventDefault();const f=new FormData(e.currentTarget);
          const decision=String(f.get('decision') ?? '');
          if(decision!=='accepted' && decision!=='waitlisted' && decision!=='rejected') {
            setCardMessages(old=>({...old,[row.id]:{error:'Lütfen önce bir karar seçin.',action:'decide'}}));
            return;
          }
          const reason=drafts[row.id]?.reason ?? '';
          void post({action:'decide',id:row.id,decision,reason},endpoint,row.id);}} />)}
      <button disabled={page===1||loading} onClick={()=>setPage(p=>p-1)}>Önceki</button>
      <span> Sayfa {page} </span>
      <button disabled={page*20>=result.count||loading} onClick={()=>setPage(p=>p+1)}>Sonraki</button>
      <h2>Yedek daveti</h2>
      <form onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);
        void post({action:'invite_next',category:f.get('category')});}}>
        <CategorySelect categories={result.categories}/>
        <button className="hero-cta" disabled={busy}>Sıradaki yedeği davet et</button>
      </form>
      <h2>Seçim iletileri</h2>
      <button className="hero-cta" disabled={busy} onClick={()=>void post({},'/api/organizer/events/'+encodeURIComponent(slug)+'/outbox/dispatch')}>Yerel teslimi çalıştır</button>
      {messages.length===0 && <p>İleti yok.</p>}
      <ul>{messages.map(m=><li key={m.id}>#{m.applicationId} · {selectionLabel(m.type)} · {selectionLabel(m.status)} · {m.attempts}
        {['retry_scheduled','failed'].includes(m.status) && <button disabled={busy} onClick={()=>void post({action:'retry',id:m.id})}>Yeniden dene</button>}</li>)}</ul>
      <a className="nav-link" href={'/api/organizer/events/'+encodeURIComponent(slug)+'/selection/export'}>Asil ve yedek CSV indir</a>
    </>}
  </section>;
}
