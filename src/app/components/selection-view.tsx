import type { FormEventHandler } from 'react';
import type { SelectionRow, SelectionSettings } from '@/lib/selection/selection-types';
import type { ApplicationDocumentMetadata } from '@/lib/applications/types';
import styles from './selection.module.css';

type Submit = FormEventHandler<HTMLFormElement>;
export function SelectionSettingsForm({settings,onSubmit,busy}: {settings:SelectionSettings;onSubmit:Submit;busy:boolean}) {
  return <form className={styles.panel} onSubmit={onSubmit}>
    <h2>Değerlendirme ayarları</h2>
    <p>Ölçütleri JSON listesi olarak düzenleyin. Her öğede key, label ve weight bulunmalıdır.</p>
    <label>Ölçütler<textarea name="criteria" rows={6} defaultValue={JSON.stringify(settings.criteria,null,2)} required /></label>
    <label>2. ve 3. sınıf ek puanı<input name="classPriority" type="number" min="0" max="100" step="any" defaultValue={settings.classPriority} required /></label>
    <label>Önceki ret ek puanı<input name="rejectionPriority" type="number" min="0" max="100" step="any" defaultValue={settings.rejectionPriority} required /></label>
    <label>Son yanıt tarihi (saat dilimli ISO)<input name="deadline" placeholder="2030-01-01T12:00:00+03:00" defaultValue={settings.responseDeadline ?? ''} /></label>
    <button disabled={busy}>Ayarları kaydet</button>
  </form>;
}
export function SelectionFiltersForm({onSubmit}: {onSubmit:Submit}) {
  return <form className={styles.panel} onSubmit={onSubmit}>
    <h2>Liste süzgeçleri</h2>
    <label>Durum<select name="status"><option value="">Tümü</option>{['submitted','under_review','accepted','waitlisted','rejected','withdrawn'].map(v=><option key={v}>{v}</option>)}</select></label>
    <label>Kategori<input name="category" /></label>
    <label>Sınıf<select name="classYear"><option value="">Tümü</option>{[0,1,2,3,4,5,6].map(v=><option key={v}>{v}</option>)}</select></label>
    <label>Bölüm<input name="department" /></label>
    <label>Öğrencilik<select name="verification"><option value="">Tümü</option>{['unverified','pending_review','verified','rejected'].map(v=><option key={v}>{v}</option>)}</select></label>
    <label>Önceki ret<select name="previousRejection"><option value="">Tümü</option><option value="true">Var</option><option value="false">Yok</option></select></label>
    <label>Sıralama<select name="sort"><option value="score">Puan</option><option value="name">Ad</option><option value="department">Bölüm</option></select></label>
    <button>Süz</button>
  </form>;
}
export function SelectionCard({slug,row,settings,documents,onEvaluate,onDecision,onDocuments,onGithub,busy}: {
  slug:string;row:SelectionRow;settings:SelectionSettings;documents?:ApplicationDocumentMetadata[];onEvaluate:Submit;onDecision:Submit;
  onDocuments:()=>void;onGithub:()=>void;busy:boolean;
}) {
  return <article className={styles.panel}>
    <h3>{row.fullName} · #{row.id}</h3>
    <p>{row.category} · {row.classYear}. sınıf · {row.department} · {row.applicationStatus}</p>
    <p>E-posta {row.emailVerificationStatus} · Öğrencilik {row.studentStatusVerification}</p>
    <p>Toplam {row.total.toFixed(2)} = ağırlıklı {row.weightedScore.toFixed(2)} + sınıf {row.classBonus} + ret {row.rejectionBonus} · {row.reviewerCount} değerlendirme</p>
    <p>Önceki retler {row.previousRejections.map(r=>r.name+' '+r.year).join(', ') || 'Yok'}</p>
    {row.portfolioUrl && <p><a href={row.portfolioUrl} target="_blank" rel="noreferrer">Portfolyo</a></p>}
    {row.githubUrl && <p><a href={row.githubUrl} target="_blank" rel="noreferrer">GitHub bağlantısı</a></p>}
    <button type="button" onClick={onDocuments} disabled={busy}>Belgeleri göster</button>
    {documents && (documents.length ? <ul>{documents.map(d=><li key={d.id}>{d.accessible ?
      <a href={'/api/events/'+encodeURIComponent(slug)+'/documents/'+d.id}>{d.documentKind}</a> : d.documentKind+' · '+d.scanStatus}</li>)}</ul> : <p>Belge yok.</p>)}
    <button type="button" onClick={onGithub} disabled={busy}>GitHub kontrolü</button>
    {row.githubStatus && <p>GitHub sonucu {row.githubStatus} · Elle değerlendirme kullanılabilir.</p>}
    {['submitted','under_review','waitlisted'].includes(row.applicationStatus) && <form onSubmit={onEvaluate}>
      <h4>Kendi değerlendirmeniz</h4>
      {settings.criteria.map(c=><label key={c.key}>{c.label}<input name={c.key} type="number" min="0" max="100" step="any" defaultValue={row.myScores[c.key] ?? ''} required /></label>)}
      <label>Özel not<textarea name="note" maxLength={2000} defaultValue={row.myNote} /></label>
      <button disabled={busy}>Puanı kaydet</button>
    </form>}
    {['under_review','waitlisted'].includes(row.applicationStatus) && <form onSubmit={onDecision}>
      <label>Karar<select name="decision"><option value="accepted">{row.applicationStatus==='waitlisted'?'Yedeği davet et':'Kabul et'}</option>{row.applicationStatus !== 'waitlisted' && <option value="waitlisted">Yedek</option>}<option value="rejected">Reddet</option></select></label>
      <label>Sıra dışı seçim gerekçesi<textarea name="reason" maxLength={2000} /></label>
      <button disabled={busy}>Kararı kaydet</button>
    </form>}
  </article>;
}
