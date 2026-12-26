'use client';

import { useState, type ChangeEvent, type FormEvent } from 'react';
import {
  formatKurusTr,
  type BudgetCategoryRecord,
  type BudgetCostSummary,
  type BudgetDirection,
  type BudgetHistoryRecord,
  type BudgetItemRecord,
  type CateringItemRecord,
  type InventoryAllocationRecord,
  type InventoryItemRecord,
  type OrganizerTaskRecord,
  type SponsorRecord,
  type SponsorSupportType,
  type TaskStatus,
} from '@/lib/budget/budget-types';
import styles from '@/app/components/community-budget.module.css';

type DashboardData = {
  event: { id: string; slug: string; name: string };
  categories: BudgetCategoryRecord[];
  sponsors: SponsorRecord[];
  items: BudgetItemRecord[];
  inventory: InventoryItemRecord[];
  allocations: InventoryAllocationRecord[];
  catering: CateringItemRecord[];
  tasks: OrganizerTaskRecord[];
  summary: BudgetCostSummary;
  history: BudgetHistoryRecord[];
  organizers: { userId: string; name: string }[];
  teams: { id: string; name: string }[];
};

type TabKey = 'summary' | 'sponsors' | 'ledger' | 'inventory' | 'catering' | 'tasks' | 'history';

function parseTlToKurus(raw: string, label: string): number {
  const normalized = raw.trim().replace(',', '.');
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) {
    throw new Error(`${label} geçerli bir tutar olmalıdır (ör. 1250,50).`);
  }
  const [whole, frac = ''] = normalized.split('.');
  return Number(whole) * 100 + Number(frac.padEnd(2, '0'));
}

function kurusToTlInput(cents: number): string {
  return (cents / 100).toFixed(2);
}

const todayDate = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date());

export function OrganizerBudgetPanel({ slug, initial }: { slug: string; initial: DashboardData }) {
  const [data, setData] = useState(initial);
  const [tab, setTab] = useState<TabKey>('summary');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [busy, setBusy] = useState(false);

  // Category state
  const [catName, setCatName] = useState('');
  const [catKind, setCatKind] = useState<BudgetDirection>('expense');

  // Sponsor form state (preserved on error / 409 / failed logo upload!)
  const [spEditId, setSpEditId] = useState<string | null>(null);
  const [spEditRev, setSpEditRev] = useState(1);
  const [spName, setSpName] = useState('');
  const [spCategory, setSpCategory] = useState('');
  const [spWebsite, setSpWebsite] = useState('');
  const [spLogoId, setSpLogoId] = useState<string | null>(null);
  const [spLogoUrl, setSpLogoUrl] = useState<string | null>(null);
  const [spSupportType, setSpSupportType] = useState<SponsorSupportType>('cash');
  const [spCashTl, setSpCashTl] = useState('0');
  const [spInKindDesc, setSpInKindDesc] = useState('');
  const [spInKindTl, setSpInKindTl] = useState('0');
  const [spPublic, setSpPublic] = useState(true);
  const [uploadingLogo, setUploadingLogo] = useState(false);

  // Budget item form state
  const [itemEditId, setItemEditId] = useState<string | null>(null);
  const [itemEditRev, setItemEditRev] = useState(1);
  const [itemDir, setItemDir] = useState<BudgetDirection>('expense');
  const [itemCatId, setItemCatId] = useState('');
  const [itemTitle, setItemTitle] = useState('');
  const [itemPlannedTl, setItemPlannedTl] = useState('0');
  const [itemActualTl, setItemActualTl] = useState('0');
  const [itemDate, setItemDate] = useState(todayDate());
  const [itemNote, setItemNote] = useState('');

  // Inventory item form state
  const [invName, setInvName] = useState('');
  const [invCat, setInvCat] = useState('');
  const [invQty, setInvQty] = useState('1');
  const [invNote, setInvNote] = useState('');

  // Allocation form state
  const [allocItemId, setAllocItemId] = useState(initial.inventory[0]?.id ?? '');
  const [allocTargetType, setAllocTargetType] = useState<'team' | 'area'>('area');
  const [allocTeamId, setAllocTeamId] = useState(initial.teams[0]?.id ?? '');
  const [allocAreaName, setAllocAreaName] = useState('');
  const [allocQty, setAllocQty] = useState('1');
  const [allocStarts, setAllocStarts] = useState('');
  const [allocEnds, setAllocEnds] = useState('');
  const [allocNote, setAllocNote] = useState('');

  // Catering form state
  const [cateringTitle, setCateringTitle] = useState('');
  const [cateringPeople, setCateringPeople] = useState('10');
  const [cateringUnitTl, setCateringUnitTl] = useState('0');
  const [cateringDate, setCateringDate] = useState(todayDate());
  const [cateringNote, setCateringNote] = useState('');

  // Organizer task form state
  const [taskTitle, setTaskTitle] = useState('');
  const [taskAssignee, setTaskAssignee] = useState('');
  const [taskDue, setTaskDue] = useState('');
  const [taskStatus, setTaskStatus] = useState<TaskStatus>('todo');
  const [taskNote, setTaskNote] = useState('');

  async function refresh() {
    const res = await fetch(`/api/events/${encodeURIComponent(slug)}/budget`, { cache: 'no-store' });
    if (!res.ok) return;
    const next = (await res.json()) as DashboardData;
    setData(next);
    if (!allocItemId && next.inventory[0]) setAllocItemId(next.inventory[0].id);
    if (!allocTeamId && next.teams[0]) setAllocTeamId(next.teams[0].id);
  }

  async function postAction(payload: Record<string, unknown>, successMsg: string) {
    setError('');
    setSuccess('');
    setBusy(true);
    try {
      const res = await fetch(`/api/events/${encodeURIComponent(slug)}/budget`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error?.message || 'İşlem tamamlanamadı.');
      await refresh();
      setSuccess(successMsg);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'İşlem başarısız.');
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function handleLogoUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setError('');
    setSuccess('');
    setUploadingLogo(true);
    try {
      const res = await fetch(`/api/events/${encodeURIComponent(slug)}/social/media?purpose=sponsor_logo`, {
        method: 'POST',
        headers: {
          'content-type': file.type || 'image/png',
          'x-file-name': encodeURIComponent(file.name),
        },
        body: file,
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error?.message || 'Logo yüklenemedi.');
      setSpLogoId(json.id);
      setSpLogoUrl(json.url);
      setSuccess('Sponsor logosu yüklendi. Formdaki bilgileriniz korunuyor.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Logo yüklenemedi.');
    } finally {
      setUploadingLogo(false);
    }
  }

  function resetSponsorForm() {
    setSpEditId(null);
    setSpEditRev(1);
    setSpName('');
    setSpCategory('');
    setSpWebsite('');
    setSpLogoId(null);
    setSpLogoUrl(null);
    setSpSupportType('cash');
    setSpCashTl('0');
    setSpInKindDesc('');
    setSpInKindTl('0');
    setSpPublic(true);
  }

  async function submitSponsor(e: FormEvent) {
    e.preventDefault();
    try {
      const cashAmountCents = spSupportType === 'in_kind' ? 0 : parseTlToKurus(spCashTl, 'Nakdi tutar');
      const inKindValueCents =
        spSupportType === 'cash' ? 0 : parseTlToKurus(spInKindTl || '0', 'Ayni destek değeri');
      const ok = await postAction(
        {
          action: 'save_sponsor',
          ...(spEditId ? { id: spEditId, revision: spEditRev } : {}),
          name: spName,
          category: spCategory,
          websiteUrl: spWebsite || null,
          logoFileId: spLogoId,
          supportType: spSupportType,
          cashAmountCents,
          inKindDescription: spInKindDesc,
          inKindValueCents,
          showOnPublicPage: spPublic,
        },
        spEditId ? 'Sponsor güncellendi.' : 'Sponsor eklendi.',
      );
      if (ok) resetSponsorForm();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sponsor tutarı geçersiz.');
    }
  }

  async function submitBudgetItem(e: FormEvent) {
    e.preventDefault();
    try {
      const plannedAmountCents = parseTlToKurus(itemPlannedTl, 'Planlanan tutar');
      const actualAmountCents = parseTlToKurus(itemActualTl, 'Gerçekleşen tutar');
      const ok = await postAction(
        {
          action: 'save_item',
          ...(itemEditId ? { id: itemEditId, revision: itemEditRev } : {}),
          direction: itemDir,
          categoryId: itemCatId || null,
          title: itemTitle,
          plannedAmountCents,
          actualAmountCents,
          itemDate,
          note: itemNote,
        },
        itemEditId ? 'Bütçe kalemi güncellendi.' : 'Bütçe kalemi eklendi.',
      );
      if (ok) {
        setItemEditId(null);
        setItemTitle('');
        setItemPlannedTl('0');
        setItemActualTl('0');
        setItemNote('');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Tutar geçersiz.');
    }
  }

  const tabs: { key: TabKey; label: string }[] = [
    { key: 'summary', label: 'Maliyet raporu' },
    { key: 'sponsors', label: 'Sponsorlar' },
    { key: 'ledger', label: 'Gelir ve gider' },
    { key: 'inventory', label: 'Envanter ve tahsis' },
    { key: 'catering', label: 'Yemek ve ikram' },
    { key: 'tasks', label: 'Görevler' },
    { key: 'history', label: 'Değişiklik geçmişi' },
  ];

  return (
    <div className={styles.pageWrap}>
      <div className={styles.headerRow}>
        <div>
          <h1 className={styles.pageTitle}>Sponsor, envanter ve bütçe</h1>
          <p className={styles.pageLead}>
            {data.event.name} · Tüm tutarlar kuruş duyarlılığında tutulur; hakedişler doğrudan W03 kaydından okunur.
          </p>
        </div>
        <a
          className="btn btn-primary"
          href={`/api/events/${encodeURIComponent(slug)}/budget/export`}
        >
          CSV maliyet raporu indir
        </a>
      </div>

      {error && (
        <p className={styles.noticeError} role="alert">
          {error}
        </p>
      )}
      {success && (
        <p className={styles.noticeSuccess} role="status">
          {success}
        </p>
      )}

      <div className={styles.kpiGrid}>
        <div className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Toplam gerçekleşen gelir</span>
          <span className={styles.kpiValue}>{formatKurusTr(data.summary.totalIncomeActualCents)}</span>
        </div>
        <div className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Nakdi sponsor desteği</span>
          <span className={styles.kpiValue}>{formatKurusTr(data.summary.sponsorCashIncomeCents)}</span>
        </div>
        <div className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Ayni destek (nakit dışı)</span>
          <span className={styles.kpiValue}>{formatKurusTr(data.summary.sponsorInKindValueCents)}</span>
        </div>
        <div className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Toplam gerçekleşen gider</span>
          <span className={styles.kpiValue}>{formatKurusTr(data.summary.totalExpenseActualCents)}</span>
        </div>
        <div className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Onaylı + ödenen hakediş</span>
          <span className={styles.kpiValue}>{formatKurusTr(data.summary.payoutRecognizedCents)}</span>
        </div>
        <div className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Bekleyen hakediş (ayrı)</span>
          <span className={styles.kpiValue}>{formatKurusTr(data.summary.payoutPendingCents)}</span>
        </div>
        <div className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Yemek ve ikram</span>
          <span className={styles.kpiValue}>{formatKurusTr(data.summary.cateringCostCents)}</span>
        </div>
        <div className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Kalan bakiye</span>
          <span className={styles.kpiValue}>{formatKurusTr(data.summary.balanceActualCents)}</span>
        </div>
      </div>

      <div className={styles.tabBar} role="tablist" aria-label="Bütçe bölümleri">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            className={`${styles.tabBtn} ${tab === t.key ? styles.tabBtnActive : ''}`}
            onClick={() => setTab(t.key)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'summary' && (
        <section className={styles.panel}>
          <h2 className={styles.panelTitle}>Kategoriye göre maliyet raporu</h2>
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Kategori</th>
                  <th>Tür</th>
                  <th className={styles.numCell}>Planlanan</th>
                  <th className={styles.numCell}>Gerçekleşen</th>
                </tr>
              </thead>
              <tbody>
                {data.summary.byCategory.length === 0 ? (
                  <tr>
                    <td colSpan={4}>Henüz bütçe hareketi bulunmuyor.</td>
                  </tr>
                ) : (
                  data.summary.byCategory.map((row) => (
                    <tr key={`${row.direction}:${row.category}`}>
                      <td>{row.category}</td>
                      <td>{row.direction === 'income' ? 'Gelir' : 'Gider'}</td>
                      <td className={styles.numCell}>{formatKurusTr(row.plannedCents)}</td>
                      <td className={styles.numCell}>{formatKurusTr(row.actualCents)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {tab === 'sponsors' && (
        <section className={styles.panel}>
          <h2 className={styles.panelTitle}>
            {spEditId ? 'Sponsoru düzenle' : 'Yeni sponsor ekle'}
          </h2>
          <form className={styles.formGrid} onSubmit={submitSponsor}>
            <label className={styles.field}>
              Sponsor adı
              <input className={styles.input} required maxLength={150} value={spName} onChange={(e) => setSpName(e.target.value)} />
            </label>
            <label className={styles.field}>
              Kategori
              <input className={styles.input} maxLength={100} value={spCategory} onChange={(e) => setSpCategory(e.target.value)} placeholder="Örn. Altın" />
            </label>
            <label className={styles.field}>
              Web bağlantısı (https)
              <input className={styles.input} type="url" maxLength={500} value={spWebsite} onChange={(e) => setSpWebsite(e.target.value)} placeholder="https://..." />
            </label>
            <label className={styles.field}>
              Destek türü
              <select className={styles.select} value={spSupportType} onChange={(e) => setSpSupportType(e.target.value as SponsorSupportType)}>
                <option value="cash">Nakdi</option>
                <option value="in_kind">Ayni</option>
                <option value="both">Nakdi ve ayni</option>
              </select>
            </label>
            {spSupportType !== 'in_kind' && (
              <label className={styles.field}>
                Nakdi tutar (TL)
                <input className={styles.input} type="text" required value={spCashTl} onChange={(e) => setSpCashTl(e.target.value)} />
              </label>
            )}
            {spSupportType !== 'cash' && (
              <>
                <label className={styles.field}>
                  Ayni destek tahmini değeri (TL)
                  <input className={styles.input} type="text" value={spInKindTl} onChange={(e) => setSpInKindTl(e.target.value)} />
                </label>
                <label className={`${styles.field} ${styles.fieldWide}`}>
                  Ayni destek açıklaması
                  <textarea className={styles.textarea} required maxLength={1000} value={spInKindDesc} onChange={(e) => setSpInKindDesc(e.target.value)} />
                </label>
              </>
            )}
            <label className={styles.field}>
              Logo (PNG/JPEG/WebP, 5 MB)
              <input className={styles.input} type="file" accept="image/png,image/jpeg,image/webp" disabled={uploadingLogo} onChange={handleLogoUpload} />
            </label>
            <label className={styles.checkboxLabel} style={{ alignSelf: 'end' }}>
              <input type="checkbox" checked={spPublic} onChange={(e) => setSpPublic(e.target.checked)} />
              Etkinlik sayfasında göster (tutar gizli kalır)
            </label>
            {spLogoUrl && (
              <div className={styles.fieldWide}>
                <img className={styles.sponsorThumb} src={spLogoUrl} alt="Seçili logo" width={64} height={40} />
              </div>
            )}
            <div className={`${styles.actions} ${styles.fieldWide}`}>
              <button type="submit" className="btn btn-primary" disabled={busy || uploadingLogo}>
                {uploadingLogo ? 'Logo yükleniyor...' : spEditId ? 'Sponsoru güncelle' : 'Sponsor ekle'}
              </button>
              {spEditId && (
                <button type="button" className="btn btn-ghost" onClick={resetSponsorForm}>
                  Vazgeç
                </button>
              )}
            </div>
          </form>

          <div className={styles.cardList}>
            {data.sponsors.map((sp) => (
              <article key={sp.id} className={styles.card}>
                <div className={styles.headerRow}>
                  <div className={styles.actions}>
                    {sp.logoUrl && <img className={styles.sponsorThumb} src={sp.logoUrl} alt="" width={64} height={40} loading="lazy" />}
                    <div>
                      <strong>{sp.name}</strong>
                      <div className={styles.metaRow}>
                        {sp.category && <span>{sp.category}</span>}
                        <span>{sp.showOnPublicPage ? 'Herkese açık (yalnız kimlik)' : 'Gizli'}</span>
                      </div>
                    </div>
                  </div>
                  <div className={styles.actions}>
                    <button
                      type="button"
                      className={`btn btn-ghost ${styles.btnSmall}`}
                      onClick={() => {
                        setSpEditId(sp.id);
                        setSpEditRev(sp.revision);
                        setSpName(sp.name);
                        setSpCategory(sp.category);
                        setSpWebsite(sp.websiteUrl ?? '');
                        setSpLogoId(sp.logoFileId);
                        setSpLogoUrl(sp.logoUrl);
                        setSpSupportType(sp.supportType);
                        setSpCashTl(kurusToTlInput(sp.cashAmountCents));
                        setSpInKindDesc(sp.inKindDescription);
                        setSpInKindTl(kurusToTlInput(sp.inKindValueCents));
                        setSpPublic(sp.showOnPublicPage);
                      }}
                    >
                      Düzenle
                    </button>
                    <button
                      type="button"
                      className={`btn btn-ghost ${styles.btnSmall}`}
                      disabled={busy}
                      onClick={() => void postAction({ action: 'delete_sponsor', id: sp.id }, 'Sponsor silindi.')}
                    >
                      Sil
                    </button>
                  </div>
                </div>
                <div className={styles.metaRow}>
                  <span>Nakdi: {formatKurusTr(sp.cashAmountCents)}</span>
                  {sp.inKindDescription && (
                    <span>Ayni: {sp.inKindDescription} ({formatKurusTr(sp.inKindValueCents)})</span>
                  )}
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {tab === 'ledger' && (
        <section className={styles.panel}>
          <h2 className={styles.panelTitle}>Harcama ve gelir kategorileri</h2>
          <form
            className={styles.formGrid}
            onSubmit={async (e) => {
              e.preventDefault();
              const ok = await postAction(
                { action: 'save_category', name: catName, kind: catKind },
                'Kategori eklendi.',
              );
              if (ok) setCatName('');
            }}
          >
            <label className={styles.field}>
              Kategori adı
              <input className={styles.input} required maxLength={100} value={catName} onChange={(e) => setCatName(e.target.value)} />
            </label>
            <label className={styles.field}>
              Tür
              <select className={styles.select} value={catKind} onChange={(e) => setCatKind(e.target.value as BudgetDirection)}>
                <option value="expense">Gider</option>
                <option value="income">Gelir</option>
              </select>
            </label>
            <div className={styles.actions} style={{ alignSelf: 'end' }}>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                Kategori ekle
              </button>
            </div>
          </form>

          <h2 className={styles.panelTitle}>
            {itemEditId ? 'Bütçe kalemini düzenle' : 'Yeni gelir / gider kalemi'}
          </h2>
          <form className={styles.formGrid} onSubmit={submitBudgetItem}>
            <label className={styles.field}>
              Tür
              <select className={styles.select} value={itemDir} onChange={(e) => { setItemDir(e.target.value as BudgetDirection); setItemCatId(''); }}>
                <option value="expense">Gider</option>
                <option value="income">Gelir</option>
              </select>
            </label>
            <label className={styles.field}>
              Kategori
              <select className={styles.select} value={itemCatId} onChange={(e) => setItemCatId(e.target.value)}>
                <option value="">Seçilmedi (Diğer)</option>
                {data.categories.filter((c) => c.kind === itemDir).map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </label>
            <label className={styles.field}>
              Başlık
              <input className={styles.input} required maxLength={200} value={itemTitle} onChange={(e) => setItemTitle(e.target.value)} />
            </label>
            <label className={styles.field}>
              Planlanan (TL)
              <input className={styles.input} required value={itemPlannedTl} onChange={(e) => setItemPlannedTl(e.target.value)} />
            </label>
            <label className={styles.field}>
              Gerçekleşen (TL)
              <input className={styles.input} required value={itemActualTl} onChange={(e) => setItemActualTl(e.target.value)} />
            </label>
            <label className={styles.field}>
              Tarih
              <input className={styles.input} type="date" required value={itemDate} onChange={(e) => setItemDate(e.target.value)} />
            </label>
            <label className={`${styles.field} ${styles.fieldWide}`}>
              Not
              <input className={styles.input} maxLength={1000} value={itemNote} onChange={(e) => setItemNote(e.target.value)} />
            </label>
            <div className={styles.actions}>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {itemEditId ? 'Kalemi güncelle' : 'Kalem ekle'}
              </button>
              {itemEditId && (
                <button type="button" className="btn btn-ghost" onClick={() => setItemEditId(null)}>
                  Vazgeç
                </button>
              )}
            </div>
          </form>

          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Başlık</th>
                  <th>Tür / Kategori</th>
                  <th>Tarih</th>
                  <th className={styles.numCell}>Planlanan</th>
                  <th className={styles.numCell}>Gerçekleşen</th>
                  <th>İşlem</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((item) => (
                  <tr key={item.id}>
                    <td>{item.title}</td>
                    <td>{item.direction === 'income' ? 'Gelir' : 'Gider'} · {item.categoryName || 'Diğer'}</td>
                    <td>{item.itemDate}</td>
                    <td className={styles.numCell}>{formatKurusTr(item.plannedAmountCents)}</td>
                    <td className={styles.numCell}>{formatKurusTr(item.actualAmountCents)}</td>
                    <td>
                      <div className={styles.actions}>
                        <button
                          type="button"
                          className={`btn btn-ghost ${styles.btnSmall}`}
                          onClick={() => {
                            setItemEditId(item.id);
                            setItemEditRev(item.revision);
                            setItemDir(item.direction);
                            setItemCatId(item.categoryId ?? '');
                            setItemTitle(item.title);
                            setItemPlannedTl(kurusToTlInput(item.plannedAmountCents));
                            setItemActualTl(kurusToTlInput(item.actualAmountCents));
                            setItemDate(item.itemDate);
                            setItemNote(item.note);
                          }}
                        >
                          Düzenle
                        </button>
                        <button
                          type="button"
                          className={`btn btn-ghost ${styles.btnSmall}`}
                          disabled={busy}
                          onClick={() => void postAction({ action: 'delete_item', id: item.id }, 'Kalem silindi.')}
                        >
                          Sil
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {tab === 'inventory' && (
        <section className={styles.panel}>
          <h2 className={styles.panelTitle}>Yeni ekipman</h2>
          <form
            className={styles.formGrid}
            onSubmit={async (e) => {
              e.preventDefault();
              const ok = await postAction(
                { action: 'save_inventory', name: invName, category: invCat, totalQuantity: Number(invQty), note: invNote },
                'Ekipman eklendi.',
              );
              if (ok) {
                setInvName('');
                setInvCat('');
                setInvQty('1');
                setInvNote('');
              }
            }}
          >
            <label className={styles.field}>
              Ekipman adı
              <input className={styles.input} required maxLength={150} value={invName} onChange={(e) => setInvName(e.target.value)} />
            </label>
            <label className={styles.field}>
              Kategori
              <input className={styles.input} maxLength={100} value={invCat} onChange={(e) => setInvCat(e.target.value)} />
            </label>
            <label className={styles.field}>
              Toplam adet
              <input className={styles.input} type="number" min={1} max={100000} required value={invQty} onChange={(e) => setInvQty(e.target.value)} />
            </label>
            <label className={styles.field}>
              Not
              <input className={styles.input} maxLength={1000} value={invNote} onChange={(e) => setInvNote(e.target.value)} />
            </label>
            <div className={styles.actions}>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                Ekipman ekle
              </button>
            </div>
          </form>

          <h2 className={styles.panelTitle}>Ekipman tahsis et</h2>
          <form
            className={styles.formGrid}
            onSubmit={async (e) => {
              e.preventDefault();
              const ok = await postAction(
                {
                  action: 'allocate',
                  inventoryItemId: allocItemId,
                  targetType: allocTargetType,
                  teamId: allocTargetType === 'team' ? allocTeamId : null,
                  areaName: allocTargetType === 'area' ? allocAreaName : '',
                  quantity: Number(allocQty),
                  startsAt: allocStarts,
                  endsAt: allocEnds,
                  note: allocNote,
                },
                'Ekipman tahsis edildi.',
              );
              if (ok) {
                setAllocAreaName('');
                setAllocQty('1');
                setAllocNote('');
              }
            }}
          >
            <label className={styles.field}>
              Ekipman
              <select className={styles.select} required value={allocItemId} onChange={(e) => setAllocItemId(e.target.value)}>
                <option value="">Seçin</option>
                {data.inventory.map((i) => (
                  <option key={i.id} value={i.id}>{i.name} ({i.totalQuantity} adet)</option>
                ))}
              </select>
            </label>
            <label className={styles.field}>
              Hedef tür
              <select className={styles.select} value={allocTargetType} onChange={(e) => setAllocTargetType(e.target.value as 'team' | 'area')}>
                <option value="area">Çalışma alanı</option>
                <option value="team">Takım</option>
              </select>
            </label>
            {allocTargetType === 'team' ? (
              <label className={styles.field}>
                Takım
                <select className={styles.select} required value={allocTeamId} onChange={(e) => setAllocTeamId(e.target.value)}>
                  <option value="">Seçin</option>
                  {data.teams.map((t) => (
                    <option key={t.id} value={t.id}>{t.name}</option>
                  ))}
                </select>
              </label>
            ) : (
              <label className={styles.field}>
                Alan adı
                <input className={styles.input} required maxLength={150} value={allocAreaName} onChange={(e) => setAllocAreaName(e.target.value)} />
              </label>
            )}
            <label className={styles.field}>
              Adet
              <input className={styles.input} type="number" min={1} max={100000} required value={allocQty} onChange={(e) => setAllocQty(e.target.value)} />
            </label>
            <label className={styles.field}>
              Başlangıç (TRT)
              <input className={styles.input} type="datetime-local" required value={allocStarts} onChange={(e) => setAllocStarts(e.target.value)} />
            </label>
            <label className={styles.field}>
              Bitiş (TRT)
              <input className={styles.input} type="datetime-local" required value={allocEnds} onChange={(e) => setAllocEnds(e.target.value)} />
            </label>
            <div className={styles.actions}>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                Tahsis et
              </button>
            </div>
          </form>

          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Ekipman</th>
                  <th>Hedef</th>
                  <th className={styles.numCell}>Adet</th>
                  <th>Durum</th>
                  <th>İşlem</th>
                </tr>
              </thead>
              <tbody>
                {data.allocations.map((a) => (
                  <tr key={a.id}>
                    <td>{a.inventoryItemName}</td>
                    <td>{a.targetType === 'team' ? a.teamName : a.areaName}</td>
                    <td className={styles.numCell}>{a.quantity}</td>
                    <td>{a.status === 'returned' ? 'İade edildi' : 'Tahsiste'}</td>
                    <td>
                      {a.status === 'allocated' && (
                        <button
                          type="button"
                          className={`btn btn-ghost ${styles.btnSmall}`}
                          disabled={busy}
                          onClick={() => void postAction({ action: 'return_allocation', id: a.id }, 'İade kaydedildi.')}
                        >
                          İade al
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {tab === 'catering' && (
        <section className={styles.panel}>
          <h2 className={styles.panelTitle}>Yemek ve ikram kaydı</h2>
          <form
            className={styles.formGrid}
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                const unitAmountCents = parseTlToKurus(cateringUnitTl, 'Birim tutar');
                const ok = await postAction(
                  {
                    action: 'save_catering',
                    title: cateringTitle,
                    personCount: Number(cateringPeople),
                    unitAmountCents,
                    itemDate: cateringDate,
                    note: cateringNote,
                  },
                  'Yemek/ikram eklendi.',
                );
                if (ok) {
                  setCateringTitle('');
                  setCateringUnitTl('0');
                  setCateringNote('');
                }
              } catch (err) {
                setError(err instanceof Error ? err.message : 'Birim tutar geçersiz.');
              }
            }}
          >
            <label className={styles.field}>
              Başlık
              <input className={styles.input} required maxLength={200} value={cateringTitle} onChange={(e) => setCateringTitle(e.target.value)} />
            </label>
            <label className={styles.field}>
              Kişi sayısı
              <input className={styles.input} type="number" min={1} max={100000} required value={cateringPeople} onChange={(e) => setCateringPeople(e.target.value)} />
            </label>
            <label className={styles.field}>
              Birim tutar (TL)
              <input className={styles.input} required value={cateringUnitTl} onChange={(e) => setCateringUnitTl(e.target.value)} />
            </label>
            <label className={styles.field}>
              Tarih
              <input className={styles.input} type="date" required value={cateringDate} onChange={(e) => setCateringDate(e.target.value)} />
            </label>
            <div className={styles.actions}>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                Ekle
              </button>
            </div>
          </form>

          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Başlık</th>
                  <th className={styles.numCell}>Kişi</th>
                  <th className={styles.numCell}>Birim</th>
                  <th className={styles.numCell}>Toplam</th>
                  <th>Tarih</th>
                  <th>İşlem</th>
                </tr>
              </thead>
              <tbody>
                {data.catering.map((c) => (
                  <tr key={c.id}>
                    <td>{c.title}</td>
                    <td className={styles.numCell}>{c.personCount}</td>
                    <td className={styles.numCell}>{formatKurusTr(c.unitAmountCents)}</td>
                    <td className={styles.numCell}>{formatKurusTr(c.totalAmountCents)}</td>
                    <td>{c.itemDate}</td>
                    <td>
                      <button
                        type="button"
                        className={`btn btn-ghost ${styles.btnSmall}`}
                        disabled={busy}
                        onClick={() => void postAction({ action: 'delete_catering', id: c.id }, 'Kayıt silindi.')}
                      >
                        Sil
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {tab === 'tasks' && (
        <section className={styles.panel}>
          <h2 className={styles.panelTitle}>Organizatör görevleri</h2>
          <form
            className={styles.formGrid}
            onSubmit={async (e) => {
              e.preventDefault();
              const ok = await postAction(
                {
                  action: 'save_task',
                  title: taskTitle,
                  assigneeUserId: taskAssignee || null,
                  dueDate: taskDue || null,
                  status: taskStatus,
                  note: taskNote,
                },
                'Görev eklendi.',
              );
              if (ok) {
                setTaskTitle('');
                setTaskNote('');
              }
            }}
          >
            <label className={styles.field}>
              Görev başlığı
              <input className={styles.input} required maxLength={200} value={taskTitle} onChange={(e) => setTaskTitle(e.target.value)} />
            </label>
            <label className={styles.field}>
              Sorumlu organizatör
              <select className={styles.select} value={taskAssignee} onChange={(e) => setTaskAssignee(e.target.value)}>
                <option value="">Atanmadı</option>
                {data.organizers.map((o) => (
                  <option key={o.userId} value={o.userId}>{o.name}</option>
                ))}
              </select>
            </label>
            <label className={styles.field}>
              Son tarih
              <input className={styles.input} type="date" value={taskDue} onChange={(e) => setTaskDue(e.target.value)} />
            </label>
            <label className={styles.field}>
              Durum
              <select className={styles.select} value={taskStatus} onChange={(e) => setTaskStatus(e.target.value as TaskStatus)}>
                <option value="todo">Yapılacak</option>
                <option value="doing">Devam ediyor</option>
                <option value="done">Tamamlandı</option>
              </select>
            </label>
            <div className={styles.actions}>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                Görev ekle
              </button>
            </div>
          </form>

          <div className={styles.cardList}>
            {data.tasks.map((t) => (
              <article key={t.id} className={styles.card}>
                <div className={styles.headerRow}>
                  <div>
                    <strong>{t.title}</strong>
                    <div className={styles.metaRow}>
                      <span>Sorumlu: {t.assigneeName || 'Atanmadı'}</span>
                      {t.dueDate && <span>Son tarih: {t.dueDate}</span>}
                    </div>
                  </div>
                  <div className={styles.actions}>
                    <select
                      className={styles.select}
                      style={{ width: 'auto' }}
                      aria-label={`${t.title} durumu`}
                      value={t.status}
                      onChange={(e) =>
                        void postAction(
                          {
                            action: 'save_task',
                            id: t.id,
                            revision: t.revision,
                            title: t.title,
                            assigneeUserId: t.assigneeUserId,
                            dueDate: t.dueDate,
                            status: e.target.value,
                            note: t.note,
                          },
                          'Görev durumu güncellendi.',
                        )
                      }
                    >
                      <option value="todo">Yapılacak</option>
                      <option value="doing">Devam ediyor</option>
                      <option value="done">Tamamlandı</option>
                    </select>
                    <button
                      type="button"
                      className={`btn btn-ghost ${styles.btnSmall}`}
                      disabled={busy}
                      onClick={() => void postAction({ action: 'delete_task', id: t.id }, 'Görev silindi.')}
                    >
                      Sil
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {tab === 'history' && (
        <section className={styles.panel}>
          <h2 className={styles.panelTitle}>Değişiklik geçmişi (değiştirilemez)</h2>
          {data.history.length === 0 ? (
            <p className={styles.emptyState}>Henüz değişiklik kaydı yok.</p>
          ) : (
            <div className={styles.historyList}>
              {data.history.map((h) => (
                <div key={h.id}>
                  <strong>{h.entityType}</strong> #{h.entityId} · {h.action} · {h.actorName} ·{' '}
                  {new Date(h.createdAt).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul' })}
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
