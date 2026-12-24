'use client';
import { useEffect, useState } from 'react';
import styles from './selection.module.css';
export function ParticipationPanel({slug}:{slug:string}) {
  const [invitation,setInvitation]=useState<{code:string;expiresAt:string}|null>(null);
  const [loading,setLoading]=useState(true);
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  const endpoint='/api/events/'+encodeURIComponent(slug)+'/participation';
  useEffect(()=>{let active=true;
    fetch(endpoint,{cache:'no-store'}).then(async r=>{if(!r.ok)throw new Error('Davet yüklenemedi.');return r.json();})
      .then(d=>{if(active)setInvitation(d.invitation);}).catch(e=>{if(active)setError(e.message);})
      .finally(()=>{if(active)setLoading(false);});
    return ()=>{active=false;};
  },[endpoint]);
  async function respond(decision:'confirm'|'decline') {
    if(!invitation)return;
    setLoading(true);setError('');
    try {
      const r=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({code:invitation.code,decision})});
      const d=await r.json();if(!r.ok)throw new Error(d.error?.message ?? 'Yanıt kaydedilemedi.');
      setInvitation(null);setMessage(decision==='confirm'?'Katılım onaylandı.':'Davet reddedildi.');
    } catch(e){setError(e instanceof Error?e.message:'Bağlantı hatası.');}
    finally{setLoading(false);}
  }
  return <section className={styles.panel}><h1>Katılım daveti</h1>
    <p role="status">{loading?'Yükleniyor…':message || (!invitation?'Bekleyen davet yok.':'Davet hazır.')}</p>
    {error && <p role="alert">{error}</p>}
    {invitation && <><p>Son yanıt {new Date(invitation.expiresAt).toLocaleString('tr-TR',{timeZone:'Europe/Istanbul'})}</p>
      <button disabled={loading} onClick={()=>void respond('confirm')}>Katılımı onayla</button>
      <button disabled={loading} onClick={()=>void respond('decline')}>Daveti reddet</button></>}
  </section>;
}
