import styles from './organizer-reports.module.css';
import type { CSSProperties } from 'react';
import { PrintReportButton } from '@/app/components/print-report-button';
import { formatKurusTr } from '@/lib/budget/budget-types';
import { formatReportPercent, type getEventReport } from '@/lib/reports/reports-service';
import { formatScoreTr } from '@/lib/jury/jury-types';

type Report = Awaited<ReturnType<typeof getEventReport>>;

const statusLabels: Record<string, string> = {
  draft: 'Taslak',
  submitted: 'Gönderildi',
  under_review: 'İncelemede',
  accepted: 'Kabul edildi',
  waitlisted: 'Yedek',
  rejected: 'Reddedildi',
  withdrawn: 'Geri çekildi',
};

function reportQuery(filters: Report['filters']) {
  const query = new URLSearchParams();
  if (filters.from) query.set('from', filters.from);
  if (filters.to) query.set('to', filters.to);
  if (filters.faculty) query.set('faculty', filters.faculty);
  if (filters.department) query.set('department', filters.department);
  if (filters.classYear !== null) query.set('classYear', String(filters.classYear));
  if (filters.category) query.set('category', filters.category);
  return query.toString();
}

function SummaryCards({ items }: { items: Array<{ label: string; value: string | number }> }) {
  return <div className="reportSummary">{items.map((item) => (
    <div className="reportMetric" key={item.label}><span>{item.label}</span><strong>{item.value}</strong></div>
  ))}</div>;
}

function BreakdownTable({ title, rows }: { title: string; rows: Array<{ label: string; count: number }> }) {
  const max = Math.max(1, ...rows.map((row) => row.count));
  return (
    <div className="reportBreakdown">
      <h3>{title}</h3>
      {rows.length === 0 ? <p className="reportEmpty">Bu süzgeçte kayıt yok.</p> : (
        <div className="reportTableWrap">
          <table>
            <thead><tr><th scope="col">Kırılım</th><th scope="col">Sayı</th><th scope="col">Dağılım</th></tr></thead>
            <tbody>{rows.map((row) => (
              <tr key={row.label}>
                <th scope="row">{row.label}</th>
                <td>{row.count}</td>
                <td><div className="reportBar" aria-hidden="true"><span style={{ '--bar-width': String((row.count / max) * 100) + '%' } as CSSProperties} /></div></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function ValueBars({ title, rows, maxValue }: { title: string; rows: Array<{ label: string; value: string; weight: number }>; maxValue?: number }) {
  const max = maxValue ?? Math.max(1, ...rows.map((row) => Math.abs(row.weight)));
  return (
    <div className="reportBreakdown">
      <h3>{title}</h3>
      {rows.length === 0 ? <p className="reportEmpty">Bu süzgeçte kayıt yok.</p> : (
        <div className="reportTableWrap"><table>
          <thead><tr><th scope="col">Gösterge</th><th scope="col">Değer</th><th scope="col">Dağılım</th></tr></thead>
          <tbody>{rows.map((row) => <tr key={row.label}>
            <th scope="row">{row.label}</th><td>{row.value}</td>
            <td><div className="reportBar" aria-hidden="true"><span style={{ '--bar-width': String(Math.min((Math.abs(row.weight) / max) * 100, 100)) + '%' } as CSSProperties} /></div></td>
          </tr>)}</tbody>
        </table></div>
      )}
    </div>
  );
}

function CsvLink({ slug, section, query }: { slug: string; section: string; query: string }) {
  const suffix = query ? '&' + query : '';
  return <a className="btn btn-ghost noPrint" href={'/api/organizer/events/' + encodeURIComponent(slug) + '/reports/export?section=' + section + suffix}>CSV indir</a>;
}

export function OrganizerEventReports({ report }: { report: Report }) {
  const query = reportQuery(report.filters);
  const applicationStatuses = report.applications.statuses.map((row) => ({
    label: statusLabels[row.status] ?? 'Diğer',
    count: row.count,
  }));
  const applicationRate = report.applications.total
    ? '%' + formatReportPercent(Math.round((report.applications.accepted / report.applications.total) * 10000) / 100)
    : '—';

  return (
    <div className={styles.scope}>
    <article className="reportPage">
      <div className="reportHeading">
        <div>
          <p className="eyebrow">{report.event.name}</p>
          <h1>Etkinlik raporları</h1>
          <p>Rapor tarihi: {report.reportDate}</p>
        </div>
        <div className="reportActions noPrint">
          <PrintReportButton />
        </div>
      </div>

      <form method="get" className="reportFilters noPrint" aria-label="Rapor süzgeçleri">
        <label>Tarih başlangıcı<input type="date" name="from" defaultValue={report.filters.from ?? ''} /></label>
        <label>Tarih bitişi<input type="date" name="to" defaultValue={report.filters.to ?? ''} /></label>
        <label>Fakülte<select name="faculty" defaultValue={report.filters.faculty ?? ''}><option value="">Tüm fakülteler</option>{report.options.faculties.map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
        <label>Bölüm<select name="department" defaultValue={report.filters.department ?? ''}><option value="">Tüm bölümler</option>{report.options.departments.map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
        <label>Sınıf<select name="classYear" defaultValue={report.filters.classYear === null ? '' : String(report.filters.classYear)}><option value="">Tüm sınıflar</option>{report.options.classYears.map((value) => <option key={value} value={value}>{value === 0 ? 'Hazırlık' : String(value) + '. sınıf'}</option>)}</select></label>
        <label>Başvuru kategorisi<select name="category" defaultValue={report.filters.category ?? ''}><option value="">Tüm kategoriler</option>{report.options.categories.map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
        <div className="reportActions"><button className="btn btn-primary" type="submit">Süz</button><a className="btn btn-ghost" href={'/organizer/events/' + encodeURIComponent(report.event.slug) + '/reports'}>Temizle</a></div>
      </form>

      <section className="reportSection" aria-labelledby="applications-heading">
        <div className="reportSectionHeading"><div><h2 id="applications-heading">Başvurular</h2><p>Tarih ve kişi süzgeçleri başvuruların gönderim tarihine göre uygulanır.</p></div><CsvLink slug={report.event.slug} section="applications" query={query} /></div>
        <SummaryCards items={[{ label: 'Toplam başvuru', value: report.applications.total }, { label: 'Kabul', value: report.applications.accepted }, { label: 'Ret', value: report.applications.rejected }, { label: 'Yedek', value: report.applications.waitlisted }, { label: 'Kabul oranı', value: applicationRate }, { label: 'Tekrar başvuru', value: report.applications.repeats }]} />
        {report.applications.total === 0 ? <p className="reportEmpty">Bu süzgeçte başvuru yok.</p> : <BreakdownTable title="Durum dağılımı" rows={applicationStatuses} />}
        <div className="reportBreakdownGrid">
          <BreakdownTable title="Fakülte" rows={report.applications.breakdowns.faculty} />
          <BreakdownTable title="Bölüm" rows={report.applications.breakdowns.department} />
          <BreakdownTable title="Sınıf" rows={report.applications.breakdowns.classYear.map((row) => ({ ...row, label: row.label === '0' ? 'Hazırlık' : row.label + '. sınıf' }))} />
          <BreakdownTable title="Kategori" rows={report.applications.breakdowns.category} />
        </div>
      </section>

      <section className="reportSection" aria-labelledby="training-heading">
        <div className="reportSectionHeading"><div><h2 id="training-heading">Eğitim</h2><p>Tarih oturum gününe, kişi süzgeçleri yoklama kayıtlarına uygulanır. İptal oturumları dışarıda. Katılım oranında mazeretli kayıtlar paydada yer almaz; oran toplam katılım kayıtlarından hesaplanır.</p></div><CsvLink slug={report.event.slug} section="training" query={query} /></div>
        <SummaryCards items={[
          { label: 'Katıldı', value: report.training.present },
          { label: 'Geç kaldı', value: report.training.late },
          { label: 'Mazeretli', value: report.training.excused },
          { label: 'Gelmedi', value: report.training.absent },
          { label: 'Toplam devam oranı', value: report.training.attendanceRate === null ? '—' : '%' + formatReportPercent(report.training.attendanceRate) },
          { label: 'Planlanan saat', value: (report.training.plannedMinutes / 60).toFixed(2).replace('.', ',') },
          { label: 'Yoklaması alınan oturum saati', value: (report.training.realizedMinutes / 60).toFixed(2).replace('.', ',') },
        ]} />
        <p className="reportNote">Gerçekleşen saat, yoklaması alınan oturumların planlanan süresidir.</p>
        <ValueBars title="Oturum başına katılan ve geç kalan" maxValue={100} rows={report.training.sessions.map((row) => {
          const attendanceCount = row.present + row.late;
          const countedAttendance = attendanceCount + row.absent;
          return {
            label: row.title,
            value: String(attendanceCount) + ' / ' + String(countedAttendance),
            weight: countedAttendance === 0 ? 0 : (attendanceCount / countedAttendance) * 100,
          };
        })} />
        {report.training.sessions.length === 0 ? <p className="reportEmpty">Bu süzgeçte eğitim oturumu yok.</p> : (
          <div className="reportTableWrap"><table>
            <thead><tr><th scope="col">Oturum</th><th scope="col">Tarih</th><th scope="col">Katıldı</th><th scope="col">Geç kaldı</th><th scope="col">Mazeretli</th><th scope="col">Gelmedi</th><th scope="col">Devam oranı</th><th scope="col">Planlı saat</th></tr></thead>
            <tbody>{report.training.sessions.map((row) => <tr key={row.title + '-' + row.startsAt}><th scope="row">{row.title}</th><td>{new Intl.DateTimeFormat('tr-TR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Istanbul' }).format(new Date(row.startsAt))}</td><td>{row.present}</td><td>{row.late}</td><td>{row.excused}</td><td>{row.absent}</td><td>{row.attendanceRate === null ? '—' : '%' + formatReportPercent(row.attendanceRate)}</td><td>{(row.plannedMinutes / 60).toFixed(2).replace('.', ',')}</td></tr>)}</tbody>
          </table></div>
        )}
      </section>

      <section className="reportSection" aria-labelledby="payouts-heading">
        <div className="reportSectionHeading"><div><h2 id="payouts-heading">Hakediş</h2><p>Tarih süzgeci eğitim tarihine göre uygulanır. Fakülte, bölüm, sınıf ve kategori hakedişleri etkilemez.</p></div><CsvLink slug={report.event.slug} section="payouts" query={query} /></div>
        <SummaryCards items={[{ label: 'Bekleyen', value: formatKurusTr(report.payouts.pendingCents) }, { label: 'Onaylanan', value: formatKurusTr(report.payouts.approvedCents) }, { label: 'Ödenen', value: formatKurusTr(report.payouts.paidCents) }]} />
        <ValueBars title="Hakediş durumu" rows={[{ label: 'Bekleyen', value: formatKurusTr(report.payouts.pendingCents), weight: report.payouts.pendingCents }, { label: 'Onaylanan', value: formatKurusTr(report.payouts.approvedCents), weight: report.payouts.approvedCents }, { label: 'Ödenen', value: formatKurusTr(report.payouts.paidCents), weight: report.payouts.paidCents }]} />
        {report.payouts.instructors.length === 0 ? <p className="reportEmpty">Bu süzgeçte hakediş kaydı yok.</p> : (
          <div className="reportTableWrap"><table><thead><tr><th scope="col">Eğitmen</th><th scope="col">Bekleyen</th><th scope="col">Onaylanan</th><th scope="col">Ödenen</th><th scope="col">Toplam</th></tr></thead><tbody>
            {report.payouts.instructors.map((row) => <tr key={row.name}><th scope="row">{row.name}</th><td>{formatKurusTr(row.pendingCents)}</td><td>{formatKurusTr(row.approvedCents)}</td><td>{formatKurusTr(row.paidCents)}</td><td>{formatKurusTr(row.totalCents)}</td></tr>)}
          </tbody></table></div>
        )}
      </section>

      <section className="reportSection" aria-labelledby="budget-heading">
        <div className="reportSectionHeading"><div><h2 id="budget-heading">Bütçe</h2><p>Bütçe özeti tüm kayıtları kapsar; tarih ve kişi süzgeçleri bütçeyi etkilemez.</p></div><CsvLink slug={report.event.slug} section="budget" query={query} /></div>
        <SummaryCards items={[{ label: 'Gelir', value: formatKurusTr(report.budget.totalIncomeActualCents) }, { label: 'Gider', value: formatKurusTr(report.budget.totalExpenseActualCents) }, { label: 'Kalan', value: formatKurusTr(report.budget.balanceActualCents) }]} />
        <ValueBars title="Kategori gerçekleşen tutarları" rows={report.budget.byCategory.map((row) => ({ label: row.category + (row.direction === 'income' ? ' · Gelir' : ' · Gider'), value: formatKurusTr(row.actualCents), weight: row.actualCents }))} />
        {report.budget.byCategory.length === 0 ? <p className="reportEmpty">Bütçe kaydı yok.</p> : (
          <div className="reportTableWrap"><table><thead><tr><th scope="col">Kategori</th><th scope="col">Yön</th><th scope="col">Planlanan</th><th scope="col">Gerçekleşen</th></tr></thead><tbody>
            {report.budget.byCategory.map((row) => <tr key={row.direction + '-' + row.category}><th scope="row">{row.category}</th><td>{row.direction === 'income' ? 'Gelir' : 'Gider'}</td><td>{formatKurusTr(row.plannedCents)}</td><td>{formatKurusTr(row.actualCents)}</td></tr>)}
          </tbody></table></div>
        )}
      </section>

      <section className="reportSection" aria-labelledby="games-heading">
        <div className="reportSectionHeading"><div><h2 id="games-heading">Oyun teslimi</h2><p>Tarih süzgeci sürümlerin ve yayınların tarihine göre uygulanır; takım toplamı tüm takımları kapsar. Kişi süzgeçleri takım üyelerinin başvurularına göre uygulanır. Demo oyunlar sayılmaz.</p></div><CsvLink slug={report.event.slug} section="games" query={query} /></div>
        <SummaryCards items={[{ label: 'Takım', value: report.games.teamCount }, { label: 'Teslim eden', value: report.games.submittedTeamCount }, { label: 'Teslim etmeyen', value: report.games.unsubmittedTeamCount }, { label: 'Sürüm', value: report.games.versionCount }, { label: 'Yayımlanan oyun', value: report.games.publishedGameCount }]} />
        <ValueBars title="Teslim ve yayın sayıları" rows={[{ label: 'Teslim eden takım', value: String(report.games.submittedTeamCount), weight: report.games.submittedTeamCount }, { label: 'Teslim etmeyen takım', value: String(report.games.unsubmittedTeamCount), weight: report.games.unsubmittedTeamCount }, { label: 'Sürüm', value: String(report.games.versionCount), weight: report.games.versionCount }, { label: 'Yayımlanan oyun', value: String(report.games.publishedGameCount), weight: report.games.publishedGameCount }]} />
      </section>

      <section className="reportSection" aria-labelledby="jury-heading">
        <div className="reportSectionHeading">
          <div><h2 id="jury-heading">Jüri ve sonuçlar</h2><p>Jüri puanları ve notları kişi bazında gösterilmez. Oy sayıları geçerli ve geçersiz oy kayıtlarını içerir.</p></div>
          <CsvLink slug={report.event.slug} section="jury" query={query} />
        </div>
        <SummaryCards items={[
          { label: 'Atanan değerlendirme', value: report.jury.assignedEvaluations },
          { label: 'Tamamlanan değerlendirme', value: report.jury.completedEvaluations },
          { label: 'Değerlendirilen oyun', value: report.jury.evaluatedGames },
          { label: 'Geçerli oy', value: report.jury.validVotes },
          { label: 'Geçersiz oy', value: report.jury.invalidVotes },
        ]} />
        {!report.jury.results ? <p className="reportEmpty">Sonuçlar henüz yayımlanmadı.</p> : (
          <>
            {report.jury.results.rows.length > 0 && (
              <div className="reportTableWrap"><table>
                <thead><tr><th scope="col">Sıra</th><th scope="col">Oyun</th><th scope="col">Takım</th><th scope="col">Toplam puan</th></tr></thead>
                <tbody>{report.jury.results.rows.map((row, index) => (
                  <tr key={`${row.title}-${index}`}><td>{row.rank === null ? '—' : row.rank}{row.tied ? ' (eşit)' : ''}</td><th scope="row">{row.title}</th><td>{row.teamName}</td><td>{formatScoreTr(row.score)}</td></tr>
                ))}</tbody>
              </table></div>
            )}
            {report.jury.results.awards.length > 0 && (
              <div className="reportTableWrap"><table>
                <thead><tr><th scope="col">Ödül</th><th scope="col">Kazanan oyun</th><th scope="col">Takım</th></tr></thead>
                <tbody>{report.jury.results.awards.map((award, index) => (
                  <tr key={`${award.categoryLabel}-${index}`}><th scope="row">{award.categoryLabel}</th><td>{award.gameTitle}</td><td>{award.teamName}</td></tr>
                ))}</tbody>
              </table></div>
            )}
            {report.jury.results.rows.length === 0 && report.jury.results.awards.length === 0 && <p className="reportEmpty">Yayımlanmış sonuçlarda gösterilecek kayıt yok.</p>}
          </>
        )}
      </section>
    </article>
    </div>
  );
}
