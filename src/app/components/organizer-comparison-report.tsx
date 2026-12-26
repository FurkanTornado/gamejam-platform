import styles from './organizer-reports.module.css';
import type { ComparisonRow } from '@/lib/reports/reports-types';
import { PrintReportButton } from '@/app/components/print-report-button';
import { ValueBars } from '@/app/components/organizer-event-reports';
import { formatKurusTr } from '@/lib/budget/budget-types';
import { formatReportPercent } from '@/lib/reports/reports-service';

type EventOption = { slug: string; name: string; year: number };
type ComparisonReport = {
  rows: Array<Omit<ComparisonRow, 'event_id'>>;
  years: number[];
  allEvents: EventOption[];
  selectedYear: number | null;
  selectedSlugs: string[];
  reportDate: string;
};

function comparisonQuery(report: ComparisonReport) {
  const query = new URLSearchParams();
  if (report.selectedYear) query.set('year', String(report.selectedYear));
  for (const slug of report.selectedSlugs) query.append('event', slug);
  return query.toString();
}

export function OrganizerComparisonReport({ report }: { report: ComparisonReport }) {
  const query = comparisonQuery(report);
  const exportHref = '/api/organizer/reports/export' + (query ? '?' + query : '');
  return (
    <div className={styles.scope}>
    <article className="reportPage">
      <div className="reportHeading">
        <div><p className="eyebrow">Organizatör alanı</p><h1>Yıllar arası karşılaştırma</h1><p>Rapor tarihi: {report.reportDate}</p></div>
        <div className="reportActions noPrint"><a className="btn btn-ghost" href={exportHref}>CSV indir</a><PrintReportButton /></div>
      </div>
      <form method="get" className="reportFilters noPrint" aria-label="Etkinlik karşılaştırma süzgeçleri">
        <label>Yıl<select name="year" defaultValue={report.selectedYear ? String(report.selectedYear) : ''}><option value="">Tüm yıllar</option>{report.years.map((year) => <option key={year} value={year}>{year}</option>)}</select></label>
        <label>Etkinlikler<select name="event" multiple size={Math.min(6, Math.max(3, report.allEvents.length))} defaultValue={report.selectedSlugs}>{report.allEvents.map((event) => <option key={event.slug} value={event.slug}>{event.year} · {event.name}</option>)}</select><span className="reportHelp">Birden fazla etkinlik seçmek için seçim tuşunu kullanın.</span></label>
        <div className="reportActions"><button className="btn btn-primary" type="submit">Karşılaştır</button><a className="btn btn-ghost" href="/organizer/reports">Temizle</a></div>
      </form>
      {report.rows.length === 0 ? <p className="reportEmpty">Seçilen süzgeçte karşılaştırılacak etkinlik yok.</p> : (
        <div className="reportBreakdownGrid">
          <ValueBars title="Etkinlik başına başvuru" rows={report.rows.map((row) => ({ label: row.year + ' · ' + row.name, value: String(row.applications), weight: row.applications }))} />
          <ValueBars title="Etkinlik başına devam oranı" maxValue={100} rows={report.rows.map((row) => ({ label: row.year + ' · ' + row.name, value: row.attendance_rate === null ? '—' : '%' + formatReportPercent(row.attendance_rate), weight: row.attendance_rate ?? 0 }))} />
        </div>
      )}
      {report.rows.length === 0 ? null : (
        <div className="reportTableWrap">
          <table>
            <thead><tr><th scope="col">Etkinlik</th><th scope="col">Yıl</th><th scope="col">Başvuru</th><th scope="col">Kabul oranı</th><th scope="col">Devam oranı</th><th scope="col">Eğitim saati</th><th scope="col">Takım</th><th scope="col">Teslim</th><th scope="col">Oy</th><th scope="col">Gelir</th><th scope="col">Gider</th></tr></thead>
            <tbody>{report.rows.map((row) => (
              <tr key={row.slug}>
                <th scope="row">{row.name}</th>
                <td>{row.year}</td>
                <td>{row.applications}</td>
                <td>{row.applications === 0 ? '—' : '%' + formatReportPercent(Math.round((row.accepted / row.applications) * 10000) / 100)}</td>
                <td>{row.attendance_rate === null ? '—' : '%' + formatReportPercent(row.attendance_rate)}</td>
                <td>{(row.training_minutes / 60).toFixed(2).replace('.', ',')}</td>
                <td>{row.team_count}</td>
                <td>{row.submitted_team_count}</td>
                <td>{row.valid_vote_count}</td>
                <td>{formatKurusTr(Number(row.income_cents))}</td>
                <td>{formatKurusTr(Number(row.expense_cents))}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </article>
    </div>
  );
}
