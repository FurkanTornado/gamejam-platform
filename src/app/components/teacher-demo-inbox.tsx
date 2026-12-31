'use client';

import { useEffect, useState } from 'react';

type Message = { id: string; messageType: string; subject: string; bodyText: string; status: string; createdAt: string };

function safeLink(raw: string): string | null {
  try {
    const url = new URL(raw, window.location.origin);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    const local = (host: string) => ['localhost', '127.0.0.1'].includes(host);
    if (url.origin !== window.location.origin && !(local(url.hostname) && local(window.location.hostname))) return null;
    return `${window.location.origin}${url.pathname}${url.search}${url.hash}`;
  } catch { return null; }
}

function MessageBody({ body }: { body: string }) {
  const pieces = body.split(/(https?:\/\/[^\s<>"']+|\/(?:api|events|organizer|certificates)\/[^\s<>"']+)/g);
  return <p className="teacher-mail-body">{pieces.map((piece, index) => {
    // split() bağlantı parçalarını tek sıralara koyar; düz metin bağlantıya çevrilmez.
    const href = index % 2 === 1 ? safeLink(piece) : null;
    return href ? <a key={`${index}-${piece}`} href={href}>{piece}</a> : <span key={`${index}-${piece}`}>{piece}</span>;
  })}</p>;
}

export function TeacherDemoInbox() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    void fetch('/api/me/demo-inbox', { cache: 'no-store' })
      .then(async (response) => {
        const payload = await response.json();
        if (!response.ok) throw new Error(payload?.error?.message || 'Demo e-posta kutusu açılamadı.');
        setMessages(Array.isArray(payload.messages) ? payload.messages : []);
      })
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Demo e-posta kutusu açılamadı.'))
      .finally(() => setLoading(false));
  }, []);
  if (loading) return <p role="status">Demo e-postaları yükleniyor…</p>;
  if (error) return <p role="alert">{error}</p>;
  return <section className="teacher-mail-list" aria-label="Bu role gelen demo e-postaları">
    {messages.length === 0 && <p>Bu role henüz demo e-postası gelmedi. Başvuru veya duyuru akışını deneyince iletiler burada görünür.</p>}
    {messages.map((message) => <article className="teacher-mail-card" key={message.id}>
      <p className="eyebrow">{message.messageType.replaceAll('_', ' ')} · {new Date(message.createdAt).toLocaleString('tr-TR')}</p>
      <h2>{message.subject}</h2>
      <p className="teacher-mail-state">Demo iletisi</p>
      <MessageBody body={message.bodyText} />
    </article>)}
  </section>;
}
