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
export function SelectionPanel({slug}:{slug:string}) {
  const endpoint = '/api/organizer/events/'+encodeURIComponent(slug)+'/selection';
  const [result,setResult] = useState<Result>();
  const [messages,setMessages] = useState<Message[]>([]);
  const [filters,setFilters] = useState('');
  const [page,setPage] = useState(1);
  const [revision,setRevision] = useState(0);
  const [cardVersions,setCardVersions] = useState<Record<string,number>>({});
  const [settingsVersion,setSettingsVersion] = useState(0);
  const resetAfterLoad = useRef<{card?:string;settings?:boolean}>({});
  const [docs,setDocs] = useState<Record<string,ApplicationDocumentMetadata[]>>({});
  const [busy,setBusy] = useState(false);
  const [loading,setLoading] = useState(true);
  const [notice,setNotice] = useState('');
  const [error,setError] = useState('');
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
          const reset=resetAfterLoad.current;
          if(reset.card) { const id=reset.card; setCardVersions(old=>({...old,[id]:(old[id]??0)+1})); }
          if(reset.settings) setSettingsVersion(n=>n+1);
          resetAfterLoad.current={};
        }
      }).catch(e=>{if(active)setError(e.message);}).finally(()=>{if(active)setLoading(false);});
    return ()=>{active=false;};
  },[endpoint,filters,page,revision]);
  const post = useCallback(async (body:unknown, url=endpoint)=>{
    setBusy(true);setError('');setNotice('');
    try {
      const response = await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error?.message ?? 'İşlem başarısız.');
      const action=body as {action?:string;id?:string};
      if(action.action==='evaluate' || action.action==='decide') resetAfterLoad.current={card:action.id};
      if(action.action==='settings') resetAfterLoad.current={settings:true};
      setNotice(payload.status ? 'Kontrol sonucu: '+selectionLabel(payload.status) : 'İşlem kaydedildi.');
      setRevision(n=>n+1);
    } catch(e) { setError(e instanceof Error ? e.message : 'Bağlantı hatası.'); }
    finally { setBusy(false); }
  },[endpoint]);
  function settingsSubmit(e:FormEvent<HTMLFormElement>) {
    e.preventDefault(); const f=new FormData(e.currentTarget);
    try { void post({action:'settings',settings:{criteria:JSON.parse(String(f.get('criteria'))),
      classPriority:Number(f.get('classPriority')),rejectionPriority:Number(f.get('rejectionPriority')),
      responseDeadline:fromIstanbulLocalInput(String(f.get('deadline') ?? ''))}}); }
    catch { setError('Ölçüt veya tarih geçersiz.'); }
  }
  function filterSubmit(e:FormEvent<HTMLFormElement>) {
    e.preventDefault(); const f=new FormData(e.currentTarget);
    setFilters(new URLSearchParams(Array.from(f.entries()).filter(([,v])=>String(v)!=='').map(([k,v])=>[k,String(v)])).toString());
    setPage(1);setRevision(n=>n+1);
  }
  async function documents(id:string) {
    setError('');
    try {
      const r=await fetch(endpoint+'?documents='+id,{cache:'no-store'});
      if(!r.ok) throw new Error('Belgeler yüklenemedi.');
      const data=await r.json();setDocs(old=>({...old,[id]:data.documents}));
    } catch(e) { setError(e instanceof Error?e.message:'Bağlantı hatası.'); }
  }
  return <section className={'management-panel '+styles.panel}>
    <h1>Aday değerlendirme ve kabul</h1>
    <p role="status">{loading?'Yükleniyor…':notice}</p>{error && <p role="alert">{error}</p>}
    {result && <>
      <SelectionSettingsForm key={settingsVersion} settings={result.settings} onSubmit={settingsSubmit} busy={busy} criteriaLocked={result.criteriaLocked}/>
      <SelectionFiltersForm onSubmit={filterSubmit} categories={result.categories}/>
      {!loading && result.rows.length===0 && <p>Başvuru bulunamadı.</p>}
      {result.rows.map(row=><SelectionCard key={row.id+':'+(cardVersions[row.id]??0)} slug={slug} row={row} settings={result.settings}
        documents={docs[row.id]} busy={busy} onDocuments={()=>void documents(row.id)}
        onGithub={()=>void post({action:'github',id:row.id})}
        onEvaluate={e=>{e.preventDefault();const f=new FormData(e.currentTarget);
          const scores=Object.fromEntries(result.settings.criteria.map(c=>[c.key,Number(f.get(c.key))]));
          void post({action:'evaluate',id:row.id,scores,note:f.get('note')});}}
        onDecision={e=>{e.preventDefault();const f=new FormData(e.currentTarget);
          void post({action:'decide',id:row.id,decision:f.get('decision'),reason:f.get('reason')});}} />)}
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
