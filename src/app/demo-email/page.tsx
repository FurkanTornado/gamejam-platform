import { SiteHeader } from '@/app/components/site-header';
import { TeacherDemoInbox } from '@/app/components/teacher-demo-inbox';
import { isDemoTeacherMode } from '@/lib/demo/teacher-mode.mjs';
import { notFound } from 'next/navigation';

export const dynamic = 'force-dynamic';

export default function DemoEmailPage() {
  if (!isDemoTeacherMode()) notFound();
  return <><SiteHeader /><main id="icerik" className="site-shell" tabIndex={-1}>
    <section className="management-panel" style={{ maxWidth: 900, margin: '40px auto' }}>
      <p className="eyebrow">Hoca demosu</p><h1>Demo e-posta kutusu</h1>
      <p>Bu rolün adresine gönderilen sentetik iletiler burada görünür. Dışarıya e-posta gönderilmez.</p>
      <TeacherDemoInbox />
    </section>
  </main></>;
}
