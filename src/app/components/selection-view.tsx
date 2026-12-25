'use client';
import { useEffect, useRef, useState, type FormEventHandler } from 'react';
import type { SelectionRow, SelectionSettings, Criterion } from '@/lib/selection/selection-types';
import type { ApplicationDocumentMetadata } from '@/lib/applications/types';
import { istanbulLocalInput, formatIstanbulDeadline } from '@/lib/selection/selection-time';
import { selectionLabel } from '@/lib/selection/selection-labels';
import styles from './selection.module.css';

type Submit = FormEventHandler<HTMLFormElement>;
export function SelectionSettingsForm({settings,onSubmit,busy,criteriaLocked}: {
  settings:SelectionSettings;onSubmit:Submit;busy:boolean;criteriaLocked:boolean;
}) {
  const [criteria,setCriteria] = useState<Criterion[]>(settings.criteria);
  function change(key:string, patch:Partial<Criterion>) {
    setCriteria(old=>old.map(c=>c.key===key?{...c,...patch}:c));
  }
  return <form className={'management-panel '+styles.panel} onSubmit={onSubmit}>
    <h2>Değerlendirme ayarları</h2>
    <input type="hidden" name="criteria" value={JSON.stringify(criteria)} />
    {criteriaLocked && <p>Değerlendirme başladığı için ölçüt eklenemez veya silinemez.</p>}
    {criteria.map((c,i)=><div className={styles.criterion} key={c.key}>
      <label>Ölçüt adı {i+1}<input value={c.label} maxLength={100} required onChange={e=>change(c.key,{label:e.target.value})}/></label>
      <label>Ağırlık<input type="number" min="0" max="100" step="any" value={c.weight} required
        onChange={e=>change(c.key,{weight:Number(e.target.value)})}/></label>
      <button type="button" disabled={criteriaLocked || criteria.length===1} onClick={()=>setCriteria(old=>old.filter(x=>x.key!==c.key))}>Sil</button>
    </div>)}
    <button type="button" disabled={criteriaLocked || criteria.length>=20}
      onClick={()=>setCriteria(old=>[...old,{key:'c'+crypto.randomUUID().replaceAll('-','').slice(0,30),label:'',weight:1}])}>Ölçüt ekle</button>
    <label>2. ve 3. sınıf ek puanı<input name="classPriority" type="number" min="0" max="100" step="any" defaultValue={settings.classPriority} required /></label>
    <label>Önceki ret ek puanı<input name="rejectionPriority" type="number" min="0" max="100" step="any" defaultValue={settings.rejectionPriority} required /></label>
    <label>Son yanıt tarihi (Türkiye saati)<input name="deadline" type="datetime-local" defaultValue={istanbulLocalInput(settings.responseDeadline)} /></label>
    <button className="hero-cta" disabled={busy}>Ayarları kaydet</button>
  </form>;
}
export function CategorySelect({categories,optional=false}: {categories:string[];optional?:boolean}) {
  return <label>Kategori<select name="category" required={!optional} defaultValue="">
    <option value="">{optional?'Tümü':'Kategori seçin'}</option>
    {categories.map(c=><option key={c} value={c}>{c}</option>)}
  </select></label>;
}
export function SelectionFiltersForm({onSubmit,categories}: {onSubmit:Submit;categories:string[]}) {
  return <form className={'management-panel '+styles.panel} onSubmit={onSubmit}>
    <h2>Liste süzgeçleri</h2>
    <label>Durum<select name="status"><option value="">Tümü</option>{['submitted','under_review','accepted','waitlisted','rejected','withdrawn'].map(v=><option key={v} value={v}>{selectionLabel(v)}</option>)}</select></label>
    <CategorySelect categories={categories} optional />
    <label>Sınıf<select name="classYear"><option value="">Tümü</option>{[0,1,2,3,4,5,6].map(v=><option key={v}>{v}</option>)}</select></label>
    <label>Bölüm<input name="department" /></label>
    <label>Öğrencilik<select name="verification"><option value="">Tümü</option>{['unverified','pending_review','verified','rejected'].map(v=><option key={v} value={v}>{selectionLabel(v)}</option>)}</select></label>
    <label>Önceki ret<select name="previousRejection"><option value="">Tümü</option><option value="true">Var</option><option value="false">Yok</option></select></label>
    <label>Sıralama<select name="sort"><option value="score">Puan</option><option value="name">Ad</option><option value="department">Bölüm</option></select></label>
    <button className="hero-cta">Süz</button>
  </form>;
}
export function SelectionCard({slug,row,settings,documents,onEvaluate,onDecision,onDocuments,onGithub,busy,draft,onDraftChange,message}: {
  slug:string;row:SelectionRow;settings:SelectionSettings;documents?:ApplicationDocumentMetadata[];onEvaluate:Submit;onDecision:Submit;
  onDocuments:()=>void;onGithub:()=>void;busy:boolean;draft?:{scores?:Record<string,string>;note?:string;reason?:string};
  onDraftChange:(patch:{scores?:Record<string,string>;note?:string;reason?:string})=>void;
  message?:{notice?:string;error?:string;action?:'documents'|'github'|'evaluate'|'decide';seq?:number};
}) {
  const verificationBlocked=row.applicationStatus==='submitted' &&
    (row.emailVerificationStatus!=='verified' || row.studentStatusVerification!=='verified');
  const scoringRequired=row.applicationStatus==='submitted' && !verificationBlocked;
  const canAct=!row.isOwn && ['submitted','under_review','waitlisted'].includes(row.applicationStatus);
  const [decision,setDecision]=useState('');
  const [decisionError,setDecisionError]=useState('');
  const [decisionErrorSeq,setDecisionErrorSeq]=useState(0);
  const errorFeedbackRef=useRef<HTMLParagraphElement|null>(null);
  const allowedDecisions=new Set<string>(['rejected']);
  if(!verificationBlocked && !scoringRequired) {
    allowedDecisions.add('accepted');
    if(row.applicationStatus!=='waitlisted') allowedDecisions.add('waitlisted');
  }
  const selectedDecision=allowedDecisions.has(decision)?decision:'';
  useEffect(()=>{setDecision('');setDecisionError('');},[row.applicationStatus]);
  const activeErrorText=decisionError || message?.error || '';
  const activeErrorTrigger=decisionError ? `local:${decisionErrorSeq}` : message?.error ? `remote:${message.seq ?? ''}:${message.error}` : '';
  useEffect(()=>{
    if(!activeErrorText) return;
    const el=errorFeedbackRef.current;
    if(!el) return;
    const rect=el.getBoundingClientRect();
    const inView=rect.top>=0 && rect.bottom<=window.innerHeight;
    if(!inView) {
      const reduced=
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ||
        document.documentElement.dataset.motion==='reduced';
      el.scrollIntoView({behavior:reduced?'auto':'smooth',block:'nearest'});
    }
  },[activeErrorText,activeErrorTrigger]);
  const renderFeedback=(action:'documents'|'github'|'evaluate'|'decide')=>{
    if(message?.action!==action) return null;
    if(message.error) return <p ref={errorFeedbackRef} className={`${styles.cardFeedback} ${styles.cardFeedbackError}`} role="alert" tabIndex={-1} data-selection-card-feedback={action}>{message.error}</p>;
    if(message.notice) return <p className={styles.cardFeedback} role="status" tabIndex={-1} data-selection-card-feedback={action}>{message.notice}</p>;
    return null;
  };
  const showFallbackFeedback=Boolean(
    (message?.error || message?.notice) && (
      !message?.action ||
      (!canAct && (message.action==='evaluate' || message.action==='decide')) ||
      (row.isOwn && message.action==='github')
    ),
  );
  return <article className={'management-panel '+styles.panel} data-selection-card={row.id}>
    <h3>{row.fullName} · #{row.id}</h3>
    <p>{row.category} · {row.classYear}. sınıf · {row.department} · {selectionLabel(row.applicationStatus)}</p>
    <p>E-posta: {selectionLabel(row.emailVerificationStatus)} · Öğrencilik: {selectionLabel(row.studentStatusVerification)}</p>
    {row.isOwn ? <p>Kendi başvurunuzun puanını göremez veya bu başvuruda karar veremezsiniz.</p> :
      <p>Toplam {row.total?.toFixed(2)} = ağırlıklı {row.weightedScore?.toFixed(2)} + sınıf {row.classBonus} + ret {row.rejectionBonus} · {row.reviewerCount} değerlendirme</p>}
    <p>Önceki retler {row.previousRejections.map(r=>r.name+' '+r.year).join(', ') || 'Yok'}</p>
    {row.portfolioUrl && <p><a className="nav-link" href={row.portfolioUrl} target="_blank" rel="noreferrer">Portfolyo</a></p>}
    {row.githubUrl && <p><a className="nav-link" href={row.githubUrl} target="_blank" rel="noreferrer">GitHub bağlantısı</a></p>}
    <button type="button" data-selection-focus="documents" onClick={onDocuments} disabled={busy}>Belgeleri göster</button>
    {renderFeedback('documents')}
    {documents && (documents.length ? <ul>{documents.map(d=><li key={d.id}>{d.accessible ?
      <a className="nav-link" href={'/api/events/'+encodeURIComponent(slug)+'/documents/'+d.id}>{selectionLabel(d.documentKind)}</a> : selectionLabel(d.documentKind)+' · '+selectionLabel(d.scanStatus)}</li>)}</ul> : <p>Belge yok.</p>)}
    {!row.isOwn && <button type="button" data-selection-focus="github" onClick={onGithub} disabled={busy}>GitHub kontrolü</button>}
    {!row.isOwn && renderFeedback('github')}
    {row.githubStatus && <p>GitHub sonucu: {selectionLabel(row.githubStatus)} · Elle değerlendirme kullanılabilir.</p>}
    {showFallbackFeedback && message?.error && <p ref={errorFeedbackRef} className={`${styles.cardFeedback} ${styles.cardFeedbackError}`} role="alert" tabIndex={-1} data-selection-card-feedback={message.action ?? 'fallback'}>{message.error}</p>}
    {showFallbackFeedback && message?.notice && <p className={styles.cardFeedback} role="status" tabIndex={-1} data-selection-card-feedback={message.action ?? 'fallback'}>{message.notice}</p>}
    {canAct && <>{verificationBlocked && <p role="note">E-posta ve öğrencilik doğrulanana kadar puanlama, kabul ve yedek kararı kapalıdır. Ret yapılabilir.</p>}{scoringRequired && <p role="note">Kabul veya yedek kararı için önce adayı puanlayın. Ret yapılabilir.</p>}<form onSubmit={onEvaluate}>
      <h4>Kendi değerlendirmeniz</h4>
      {settings.criteria.map(c=><label key={c.key}>{c.label}<input name={c.key} type="number" min="0" max="100" step="any"
        value={draft?.scores?.[c.key] ?? (row.myScores[c.key] == null ? '' : String(row.myScores[c.key]))} required
        onChange={e=>onDraftChange({scores:{[c.key]:e.target.value}})} /></label>)}
      <label>Özel not<textarea name="note" maxLength={2000} value={draft?.note ?? row.myNote}
        onChange={e=>onDraftChange({note:e.target.value})} /></label>
      <button className="hero-cta" data-selection-focus="evaluate" disabled={busy || verificationBlocked}>Puanı kaydet</button>
      {renderFeedback('evaluate')}
    </form></>}
    {canAct && <form onSubmit={e=>{
      const domValue=String(new FormData(e.currentTarget).get('decision') ?? '');
      if(!selectedDecision || !allowedDecisions.has(domValue) || domValue!==selectedDecision) {
        e.preventDefault();
        if(domValue!==selectedDecision) setDecision('');
        setDecisionError('Lütfen önce bir karar seçin.');
        setDecisionErrorSeq(n=>n+1);
        return;
      }
      setDecisionError('');
      onDecision(e);
    }}>
      <label>Karar<select name="decision" value={selectedDecision} required onChange={e=>{setDecision(e.target.value);setDecisionError('');}}>
        <option value="">Karar seçin</option>
        <option value="accepted" disabled={verificationBlocked||scoringRequired}>{row.applicationStatus==='waitlisted'?'Yedeği davet et':'Kabul et'}</option>
        {row.applicationStatus !== 'waitlisted' && <option value="waitlisted" disabled={verificationBlocked||scoringRequired}>Yedek</option>}
        <option value="rejected">Reddet</option></select></label>
      <label>Sıra dışı seçim gerekçesi<textarea name="reason" maxLength={2000} value={draft?.reason ?? ''}
        onChange={e=>onDraftChange({reason:e.target.value})} /></label>
      <button className="hero-cta" data-selection-focus="decide" disabled={busy}>Kararı kaydet</button>
      {decisionError && <p ref={errorFeedbackRef} className={`${styles.cardFeedback} ${styles.cardFeedbackError}`} role="alert" tabIndex={-1} data-selection-card-feedback="decide">{decisionError}</p>}
      {renderFeedback('decide')}
    </form>}
  </article>;
}
