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
import { ConflictNotice } from '@/app/components/conflict-notice';
import { useRecordForm, type RecordEdit, type RecordVersion } from '@/app/components/use-record-form';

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
  historyTruncated?: boolean;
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

type SponsorValues = {
  name: string; category: string; websiteUrl: string; logoFileId: string; supportType: SponsorSupportType;
  cashTl: string; inKindDescription: string; inKindTl: string; showOnPublicPage: boolean;
};
type ItemValues = {
  direction: BudgetDirection; categoryId: string; title: string; plannedTl: string; actualTl: string;
  itemDate: string; note: string;
};
type InventoryValues = { name: string; category: string; quantity: string; note: string };
type CateringValues = { title: string; people: string; unitTl: string; itemDate: string; note: string };
type TaskValues = { title: string; assigneeUserId: string; dueDate: string; status: TaskStatus; note: string };

const emptySponsor = (): SponsorValues => ({
  name: '', category: '', websiteUrl: '', logoFileId: '', supportType: 'cash', cashTl: '0',
  inKindDescription: '', inKindTl: '0', showOnPublicPage: true,
});
const emptyItem = (): ItemValues => ({
  direction: 'expense', categoryId: '', title: '', plannedTl: '0', actualTl: '0', itemDate: todayDate(), note: '',
});
const emptyInventory = (): InventoryValues => ({ name: '', category: '', quantity: '1', note: '' });
const emptyCatering = (): CateringValues => ({ title: '', people: '10', unitTl: '0', itemDate: todayDate(), note: '' });
const emptyTask = (): TaskValues => ({ title: '', assigneeUserId: '', dueDate: '', status: 'todo', note: '' });

const sponsorVersion = (sp: SponsorRecord): RecordVersion<SponsorValues> => ({
  revision: sp.revision,
  values: {
    name: sp.name, category: sp.category, websiteUrl: sp.websiteUrl ?? '', logoFileId: sp.logoFileId ?? '',
    supportType: sp.supportType, cashTl: kurusToTlInput(sp.cashAmountCents),
    inKindDescription: sp.inKindDescription, inKindTl: kurusToTlInput(sp.inKindValueCents),
    showOnPublicPage: sp.showOnPublicPage,
  },
});
const itemVersion = (item: BudgetItemRecord): RecordVersion<ItemValues> => ({
  revision: item.revision,
  values: {
    direction: item.direction, categoryId: item.categoryId ?? '', title: item.title,
    plannedTl: kurusToTlInput(item.plannedAmountCents), actualTl: kurusToTlInput(item.actualAmountCents),
    itemDate: item.itemDate, note: item.note,
  },
});
const inventoryVersion = (i: InventoryItemRecord): RecordVersion<InventoryValues> => ({
  revision: i.revision,
  values: { name: i.name, category: i.category, quantity: String(i.totalQuantity), note: i.note },
});
const cateringVersion = (c: CateringItemRecord): RecordVersion<CateringValues> => ({
  revision: c.revision,
  values: {
    title: c.title, people: String(c.personCount), unitTl: kurusToTlInput(c.unitAmountCents),
    itemDate: c.itemDate, note: c.note,
  },
});
const taskVersion = (t: OrganizerTaskRecord): RecordVersion<TaskValues> => ({
  revision: t.revision,
  values: {
    title: t.title, assigneeUserId: t.assigneeUserId ?? '', dueDate: t.dueDate ?? '', status: t.status, note: t.note,
  },
});

const SUPPORT_LABELS: Record<string, string> = { cash: 'Nakdi', in_kind: 'Ayni', both: 'Nakdi ve ayni' };
const TASK_STATUS_LABELS: Record<string, string> = { todo: 'Yapılacak', doing: 'Devam ediyor', done: 'Tamamlandı' };
const ENTITY_LABELS: Record<string, string> = {
  category: 'Kategori', sponsor: 'Sponsor', budget_item: 'Bütçe kalemi', inventory_item: 'Ekipman',
  inventory_allocation: 'Ekipman tahsisi', catering: 'Yemek ve ikram', task: 'Görev',
};
const HISTORY_ACTION_LABELS: Record<string, string> = {
  created: 'Oluşturuldu', updated: 'Güncellendi', deleted: 'Silindi', returned: 'İade alındı',
};

const SPONSOR_FIELD_LABELS = {
  name: 'Sponsor adı', category: 'Kategori', websiteUrl: 'Web bağlantısı', logoFileId: 'Logo',
  supportType: 'Destek türü', cashTl: 'Nakdi tutar (TL)', inKindDescription: 'Ayni destek açıklaması',
  inKindTl: 'Ayni destek değeri (TL)', showOnPublicPage: 'Etkinlik sayfasında göster',
};
const ITEM_FIELD_LABELS = {
  direction: 'Tür', categoryId: 'Kategori', title: 'Başlık', plannedTl: 'Planlanan (TL)',
  actualTl: 'Gerçekleşen (TL)', itemDate: 'Tarih', note: 'Not',
};
const INVENTORY_FIELD_LABELS = { name: 'Ekipman adı', category: 'Kategori', quantity: 'Toplam adet', note: 'Not' };
const CATERING_FIELD_LABELS = {
  title: 'Başlık', people: 'Kişi sayısı', unitTl: 'Birim tutar (TL)', itemDate: 'Tarih', note: 'Not',
};
const TASK_FIELD_LABELS = {
  title: 'Görev başlığı', assigneeUserId: 'Sorumlu', dueDate: 'Son tarih', status: 'Durum', note: 'Not',
};

type RecordForm<T extends Record<string, unknown>> = ReturnType<typeof useRecordForm<T>>;

export function OrganizerBudgetPanel({ slug, initial }: { slug: string; initial: DashboardData }) {
  const [data, setData] = useState(initial);
  const [tab, setTab] = useState<TabKey>('summary');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [busy, setBusy] = useState(false);

  // Category state
  const [catName, setCatName] = useState('');
  const [catKind, setCatKind] = useState<BudgetDirection>('expense');

  // Forms keep typed values on failure; see useRecordForm for save conflicts.
  const sponsorForm = useRecordForm<SponsorValues>(emptySponsor);
  const itemForm = useRecordForm<ItemValues>(emptyItem);
  const inventoryForm = useRecordForm<InventoryValues>(emptyInventory);
  const cateringForm = useRecordForm<CateringValues>(emptyCatering);
  const taskForm = useRecordForm<TaskValues>(emptyTask);
  const [uploadingLogo, setUploadingLogo] = useState(false);

  // Allocation form state
  const [allocItemId, setAllocItemId] = useState(initial.inventory[0]?.id ?? '');
  const [allocTargetType, setAllocTargetType] = useState<'team' | 'area'>('area');
  const [allocTeamId, setAllocTeamId] = useState(initial.teams[0]?.id ?? '');
  const [allocAreaName, setAllocAreaName] = useState('');
  const [allocQty, setAllocQty] = useState('1');
  const [allocStarts, setAllocStarts] = useState('');
  const [allocEnds, setAllocEnds] = useState('');
  const [allocNote, setAllocNote] = useState('');

  async function refresh(): Promise<DashboardData | null> {
    const res = await fetch(`/api/events/${encodeURIComponent(slug)}/budget`, { cache: 'no-store' });
    if (!res.ok) return null;
    const next = (await res.json()) as DashboardData;
    setData(next);
    if (!allocItemId && next.inventory[0]) setAllocItemId(next.inventory[0].id);
    if (!allocTeamId && next.teams[0]) setAllocTeamId(next.teams[0].id);
    return next;
  }

  /** Returns the freshly loaded data after a failure, so the caller can show what changed. */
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
      if (!res.ok) {
        const fresh = res.status === 409 || res.status === 404 ? await refresh() : null;
        setError(json?.error?.message || 'İşlem tamamlanamadı.');
        return { ok: false as const, fresh };
      }
      await refresh();
      setSuccess(successMsg);
      return { ok: true as const, fresh: null };
    } catch (err) {
      setError(err instanceof Error ? err.message : 'İşlem başarısız.');
      return { ok: false as const, fresh: null };
    } finally {
      setBusy(false);
    }
  }

  async function saveRecord<T extends Record<string, unknown>>(
    form: RecordForm<T>,
    values: T,
    edit: RecordEdit<T> | null,
    toPayload: (values: T) => Record<string, unknown>,
    find: (fresh: DashboardData, id: string) => RecordVersion<T> | null,
    successMsg: string,
  ) {
    let payload: Record<string, unknown>;
    try {
      payload = { ...toPayload(values), ...(edit ? { id: edit.id, revision: edit.revision } : {}) };
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Tutar geçersiz.');
      return;
    }
    const result = await postAction(payload, successMsg);
    if (result.ok) form.reset();
    else if (edit && result.fresh) form.detectConflict(edit, find(result.fresh, edit.id));
  }

  const found = <R extends { id: string }, T>(list: R[], id: string, version: (row: R) => RecordVersion<T>) => {
    const row = list.find((r) => r.id === id);
    return row ? version(row) : null;
  };

  const saveSponsorForm = (values = sponsorForm.values, edit = sponsorForm.edit) =>
    saveRecord(
      sponsorForm, values, edit,
      (v) => ({
        action: 'save_sponsor',
        name: v.name,
        category: v.category,
        websiteUrl: v.websiteUrl || null,
        logoFileId: v.logoFileId || null,
        supportType: v.supportType,
        cashAmountCents: v.supportType === 'in_kind' ? 0 : parseTlToKurus(v.cashTl, 'Nakdi tutar'),
        inKindDescription: v.inKindDescription,
        inKindValueCents: v.supportType === 'cash' ? 0 : parseTlToKurus(v.inKindTl || '0', 'Ayni destek değeri'),
        showOnPublicPage: v.showOnPublicPage,
      }),
      (fresh, id) => found(fresh.sponsors, id, sponsorVersion),
      edit ? 'Sponsor güncellendi.' : 'Sponsor eklendi.',
    );

  const saveItemForm = (values = itemForm.values, edit = itemForm.edit) =>
    saveRecord(
      itemForm, values, edit,
      (v) => ({
        action: 'save_item',
        direction: v.direction,
        categoryId: v.categoryId || null,
        title: v.title,
        plannedAmountCents: parseTlToKurus(v.plannedTl, 'Planlanan tutar'),
        actualAmountCents: parseTlToKurus(v.actualTl, 'Gerçekleşen tutar'),
        itemDate: v.itemDate,
        note: v.note,
      }),
      (fresh, id) => found(fresh.items, id, itemVersion),
      edit ? 'Bütçe kalemi güncellendi.' : 'Bütçe kalemi eklendi.',
    );

  const saveInventoryForm = (values = inventoryForm.values, edit = inventoryForm.edit) =>
    saveRecord(
      inventoryForm, values, edit,
      (v) => ({
        action: 'save_inventory', name: v.name, category: v.category, totalQuantity: Number(v.quantity), note: v.note,
      }),
      (fresh, id) => found(fresh.inventory, id, inventoryVersion),
      edit ? 'Ekipman güncellendi.' : 'Ekipman eklendi.',
    );

  const saveCateringForm = (values = cateringForm.values, edit = cateringForm.edit) =>
    saveRecord(
      cateringForm, values, edit,
      (v) => ({
        action: 'save_catering',
        title: v.title,
        personCount: Number(v.people),
        unitAmountCents: parseTlToKurus(v.unitTl, 'Birim tutar'),
        itemDate: v.itemDate,
        note: v.note,
      }),
      (fresh, id) => found(fresh.catering, id, cateringVersion),
      edit ? 'Yemek/ikram güncellendi.' : 'Yemek/ikram eklendi.',
    );

  const saveTaskForm = (values = taskForm.values, edit = taskForm.edit) =>
    saveRecord(
      taskForm, values, edit,
      (v) => ({
        action: 'save_task',
        title: v.title,
        assigneeUserId: v.assigneeUserId || null,
        dueDate: v.dueDate || null,
        status: v.status,
        note: v.note,
      }),
      (fresh, id) => found(fresh.tasks, id, taskVersion),
      edit ? 'Görev güncellendi.' : 'Görev eklendi.',
    );

  function conflictFor<T extends Record<string, unknown>>(
    form: RecordForm<T>,
    labels: Record<keyof T & string, string>,
    save: (values: T, edit: RecordEdit<T>) => void,
    format?: (key: keyof T & string, value: unknown) => string,
  ) {
    if (!form.conflict) return null;
    return (
      <ConflictNotice
        mine={form.values}
        current={form.conflict.current?.values ?? null}
        labels={labels}
        format={format}
        busy={busy}
        onSaveMine={() => {
          const next = form.mergeMine();
          if (next) save(next.values, next.edit);
        }}
        onTakeCurrent={() => form.takeCurrent()}
        onUseAsNew={() => form.useAsNew()}
      />
    );
  }

  const cancelButton = <T extends Record<string, unknown>>(form: RecordForm<T>, onCancel = form.reset) =>
    form.edit && (
      <button type="button" className="btn btn-ghost" onClick={onCancel}>
        Vazgeç
      </button>
    );

  /** An uploaded logo that no sponsor uses is removed as soon as the form lets go of it. */
  function discardLogo(fileId: string) {
    if (!fileId || data.sponsors.some((s) => s.logoFileId === fileId)) return;
    void fetch(`/api/events/${encodeURIComponent(slug)}/social/media?fileId=${encodeURIComponent(fileId)}`, {
      method: 'DELETE',
    });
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
      discardLogo(sponsorForm.values.logoFileId);
      sponsorForm.set({ logoFileId: json.id });
      setSuccess('Sponsor logosu yüklendi. Formdaki bilgileriniz korunuyor.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Logo yüklenemedi.');
    } finally {
      setUploadingLogo(false);
    }
  }

  const logoUrl = (fileId: string) =>
    `/api/events/${encodeURIComponent(slug)}/sponsors/logo/${encodeURIComponent(fileId)}`;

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
            {data.event.name} · Tüm tutarlar kuruş duyarlılığında tutulur; hakedişler eğitim kayıtlarından okunur.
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
            {sponsorForm.edit ? 'Sponsoru düzenle' : 'Yeni sponsor ekle'}
          </h2>
          <form className={styles.formGrid} onSubmit={(e) => { e.preventDefault(); void saveSponsorForm(); }}>
            <label className={styles.field}>
              Sponsor adı
              <input className={styles.input} required maxLength={150} value={sponsorForm.values.name} onChange={(e) => sponsorForm.set({ name: e.target.value })} />
            </label>
            <label className={styles.field}>
              Kategori
              <input className={styles.input} maxLength={100} value={sponsorForm.values.category} onChange={(e) => sponsorForm.set({ category: e.target.value })} placeholder="Örn. Altın" />
            </label>
            <label className={styles.field}>
              Web bağlantısı (https)
              <input className={styles.input} type="url" maxLength={500} value={sponsorForm.values.websiteUrl} onChange={(e) => sponsorForm.set({ websiteUrl: e.target.value })} placeholder="https://..." />
            </label>
            <label className={styles.field}>
              Destek türü
              <select className={styles.select} value={sponsorForm.values.supportType} onChange={(e) => sponsorForm.set({ supportType: e.target.value as SponsorSupportType })}>
                <option value="cash">Nakdi</option>
                <option value="in_kind">Ayni</option>
                <option value="both">Nakdi ve ayni</option>
              </select>
            </label>
            {sponsorForm.values.supportType !== 'in_kind' && (
              <label className={styles.field}>
                Nakdi tutar (TL)
                <input className={styles.input} type="text" required value={sponsorForm.values.cashTl} onChange={(e) => sponsorForm.set({ cashTl: e.target.value })} />
              </label>
            )}
            {sponsorForm.values.supportType !== 'cash' && (
              <>
                <label className={styles.field}>
                  Ayni destek tahmini değeri (TL)
                  <input className={styles.input} type="text" value={sponsorForm.values.inKindTl} onChange={(e) => sponsorForm.set({ inKindTl: e.target.value })} />
                </label>
                <label className={`${styles.field} ${styles.fieldWide}`}>
                  Ayni destek açıklaması
                  <textarea className={styles.textarea} required maxLength={1000} value={sponsorForm.values.inKindDescription} onChange={(e) => sponsorForm.set({ inKindDescription: e.target.value })} />
                </label>
              </>
            )}
            <label className={styles.field}>
              Logo (PNG/JPEG/WebP, 5 MB)
              <input className={styles.input} type="file" accept="image/png,image/jpeg,image/webp" disabled={uploadingLogo} onChange={handleLogoUpload} />
              <span className="teacher-only-hint">Gerçek virüs taraması yapılmaz.</span>
            </label>
            <label className={styles.checkboxLabel} style={{ alignSelf: 'end' }}>
              <input type="checkbox" checked={sponsorForm.values.showOnPublicPage} onChange={(e) => sponsorForm.set({ showOnPublicPage: e.target.checked })} />
              Etkinlik sayfasında göster (tutar gizli kalır)
            </label>
            {sponsorForm.values.logoFileId && (
              <div className={styles.fieldWide}>
                <img className={styles.sponsorThumb} src={logoUrl(sponsorForm.values.logoFileId)} alt="Seçili logo" width={64} height={40} />
              </div>
            )}
            {conflictFor(sponsorForm, SPONSOR_FIELD_LABELS, (v, e) => void saveSponsorForm(v, e), (key, value) => {
              if (key === 'supportType') return SUPPORT_LABELS[String(value)];
              if (key === 'logoFileId') return value ? (value === sponsorForm.values.logoFileId ? 'Seçtiğiniz logo' : 'Kayıtlı logo') : 'Logo yok';
              return typeof value === 'boolean' ? (value ? 'Evet' : 'Hayır') : String(value) || '(boş)';
            })}
            <div className={`${styles.actions} ${styles.fieldWide}`}>
              <button type="submit" className="btn btn-primary" disabled={busy || uploadingLogo}>
                {uploadingLogo ? 'Logo yükleniyor...' : sponsorForm.edit ? 'Sponsoru güncelle' : 'Sponsor ekle'}
              </button>
              {cancelButton(sponsorForm, () => { discardLogo(sponsorForm.values.logoFileId); sponsorForm.reset(); })}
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
                        discardLogo(sponsorForm.values.logoFileId);
                        sponsorForm.start(sp.id, sponsorVersion(sp));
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
            {itemForm.edit ? 'Bütçe kalemini düzenle' : 'Yeni gelir / gider kalemi'}
          </h2>
          <form className={styles.formGrid} onSubmit={(e) => { e.preventDefault(); void saveItemForm(); }}>
            <label className={styles.field}>
              Tür
              <select className={styles.select} value={itemForm.values.direction} onChange={(e) => itemForm.set({ direction: e.target.value as BudgetDirection, categoryId: '' })}>
                <option value="expense">Gider</option>
                <option value="income">Gelir</option>
              </select>
            </label>
            <label className={styles.field}>
              Kategori
              <select className={styles.select} value={itemForm.values.categoryId} onChange={(e) => itemForm.set({ categoryId: e.target.value })}>
                <option value="">Seçilmedi (Diğer)</option>
                {data.categories.filter((c) => c.kind === itemForm.values.direction).map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </label>
            <label className={styles.field}>
              Başlık
              <input className={styles.input} required maxLength={200} value={itemForm.values.title} onChange={(e) => itemForm.set({ title: e.target.value })} />
            </label>
            <label className={styles.field}>
              Planlanan (TL)
              <input className={styles.input} required value={itemForm.values.plannedTl} onChange={(e) => itemForm.set({ plannedTl: e.target.value })} />
            </label>
            <label className={styles.field}>
              Gerçekleşen (TL)
              <input className={styles.input} required value={itemForm.values.actualTl} onChange={(e) => itemForm.set({ actualTl: e.target.value })} />
            </label>
            <label className={styles.field}>
              Tarih
              <input className={styles.input} type="date" required value={itemForm.values.itemDate} onChange={(e) => itemForm.set({ itemDate: e.target.value })} />
            </label>
            <label className={`${styles.field} ${styles.fieldWide}`}>
              Not
              <input className={styles.input} maxLength={1000} value={itemForm.values.note} onChange={(e) => itemForm.set({ note: e.target.value })} />
            </label>
            {conflictFor(itemForm, ITEM_FIELD_LABELS, (v, e) => void saveItemForm(v, e), (key, value) => {
              if (key === 'direction') return value === 'income' ? 'Gelir' : 'Gider';
              if (key === 'categoryId') return data.categories.find((c) => c.id === value)?.name ?? 'Seçilmedi';
              return String(value) || '(boş)';
            })}
            <div className={styles.actions}>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {itemForm.edit ? 'Kalemi güncelle' : 'Kalem ekle'}
              </button>
              {cancelButton(itemForm)}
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
                          onClick={() => itemForm.start(item.id, itemVersion(item))}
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
          <h2 className={styles.panelTitle}>{inventoryForm.edit ? 'Ekipmanı düzenle' : 'Yeni ekipman'}</h2>
          <form
            className={styles.formGrid}
            onSubmit={(e) => { e.preventDefault(); void saveInventoryForm(); }}
          >
            <label className={styles.field}>
              Ekipman adı
              <input className={styles.input} required maxLength={150} value={inventoryForm.values.name} onChange={(e) => inventoryForm.set({ name: e.target.value })} />
            </label>
            <label className={styles.field}>
              Kategori
              <input className={styles.input} maxLength={100} value={inventoryForm.values.category} onChange={(e) => inventoryForm.set({ category: e.target.value })} />
            </label>
            <label className={styles.field}>
              Toplam adet
              <input className={styles.input} type="number" min={1} max={100000} required value={inventoryForm.values.quantity} onChange={(e) => inventoryForm.set({ quantity: e.target.value })} />
            </label>
            <label className={styles.field}>
              Not
              <input className={styles.input} maxLength={1000} value={inventoryForm.values.note} onChange={(e) => inventoryForm.set({ note: e.target.value })} />
            </label>
            {conflictFor(inventoryForm, INVENTORY_FIELD_LABELS, (v, e) => void saveInventoryForm(v, e))}
            <div className={styles.actions}>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {inventoryForm.edit ? 'Ekipmanı güncelle' : 'Ekipman ekle'}
              </button>
              {cancelButton(inventoryForm)}
            </div>
          </form>

          <div className={styles.cardList}>
            {data.inventory.map((i) => (
              <article key={i.id} className={styles.card}>
                <div className={styles.headerRow}>
                  <div>
                    <strong>{i.name}</strong>
                    <div className={styles.metaRow}>
                      {i.category && <span>{i.category}</span>}
                      <span>{i.totalQuantity} adet</span>
                      {i.note && <span>{i.note}</span>}
                    </div>
                  </div>
                  <button type="button" className={`btn btn-ghost ${styles.btnSmall}`}
                    onClick={() => inventoryForm.start(i.id, inventoryVersion(i))}>
                    Düzenle
                  </button>
                </div>
              </article>
            ))}
          </div>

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
          <h2 className={styles.panelTitle}>{cateringForm.edit ? 'Yemek ve ikram kaydını düzenle' : 'Yemek ve ikram kaydı'}</h2>
          <form
            className={styles.formGrid}
            onSubmit={(e) => { e.preventDefault(); void saveCateringForm(); }}
          >
            <label className={styles.field}>
              Başlık
              <input className={styles.input} required maxLength={200} value={cateringForm.values.title} onChange={(e) => cateringForm.set({ title: e.target.value })} />
            </label>
            <label className={styles.field}>
              Kişi sayısı
              <input className={styles.input} type="number" min={1} max={100000} required value={cateringForm.values.people} onChange={(e) => cateringForm.set({ people: e.target.value })} />
            </label>
            <label className={styles.field}>
              Birim tutar (TL)
              <input className={styles.input} required value={cateringForm.values.unitTl} onChange={(e) => cateringForm.set({ unitTl: e.target.value })} />
            </label>
            <label className={styles.field}>
              Tarih
              <input className={styles.input} type="date" required value={cateringForm.values.itemDate} onChange={(e) => cateringForm.set({ itemDate: e.target.value })} />
            </label>
            <label className={styles.field}>
              Not
              <input className={styles.input} maxLength={1000} value={cateringForm.values.note} onChange={(e) => cateringForm.set({ note: e.target.value })} />
            </label>
            {conflictFor(cateringForm, CATERING_FIELD_LABELS, (v, e) => void saveCateringForm(v, e))}
            <div className={styles.actions}>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {cateringForm.edit ? 'Kaydı güncelle' : 'Ekle'}
              </button>
              {cancelButton(cateringForm)}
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
                        onClick={() => cateringForm.start(c.id, cateringVersion(c))}
                      >
                        Düzenle
                      </button>{' '}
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
          <h2 className={styles.panelTitle}>{taskForm.edit ? 'Görevi düzenle' : 'Organizatör görevleri'}</h2>
          <form
            className={styles.formGrid}
            onSubmit={(e) => { e.preventDefault(); void saveTaskForm(); }}
          >
            <label className={styles.field}>
              Görev başlığı
              <input className={styles.input} required maxLength={200} value={taskForm.values.title} onChange={(e) => taskForm.set({ title: e.target.value })} />
            </label>
            <label className={styles.field}>
              Sorumlu organizatör
              <select className={styles.select} value={taskForm.values.assigneeUserId} onChange={(e) => taskForm.set({ assigneeUserId: e.target.value })}>
                <option value="">Atanmadı</option>
                {data.organizers.map((o) => (
                  <option key={o.userId} value={o.userId}>{o.name}</option>
                ))}
              </select>
            </label>
            <label className={styles.field}>
              Son tarih
              <input className={styles.input} type="date" value={taskForm.values.dueDate} onChange={(e) => taskForm.set({ dueDate: e.target.value })} />
            </label>
            <label className={styles.field}>
              Durum
              <select className={styles.select} value={taskForm.values.status} onChange={(e) => taskForm.set({ status: e.target.value as TaskStatus })}>
                <option value="todo">Yapılacak</option>
                <option value="doing">Devam ediyor</option>
                <option value="done">Tamamlandı</option>
              </select>
            </label>
            <label className={styles.field}>
              Not
              <input className={styles.input} maxLength={1000} value={taskForm.values.note} onChange={(e) => taskForm.set({ note: e.target.value })} />
            </label>
            {conflictFor(taskForm, TASK_FIELD_LABELS, (v, e) => void saveTaskForm(v, e), (key, value) => {
              if (key === 'status') return TASK_STATUS_LABELS[String(value)];
              if (key === 'assigneeUserId') return data.organizers.find((o) => o.userId === value)?.name ?? 'Atanmadı';
              return String(value) || '(boş)';
            })}
            <div className={styles.actions}>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {taskForm.edit ? 'Görevi güncelle' : 'Görev ekle'}
              </button>
              {cancelButton(taskForm)}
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
                      {t.note && <span>{t.note}</span>}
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
                      onClick={() => taskForm.start(t.id, taskVersion(t))}
                    >
                      Düzenle
                    </button>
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
          <p className={styles.muted}>
            {data.historyTruncated
              ? `En yeni 150 değişiklik kaydı gösteriliyor; daha eski kayıtlar listede yer almıyor.`
              : `${data.history.length} değişiklik kaydı gösteriliyor.`}
          </p>
          {data.history.length === 0 ? (
            <p className={styles.emptyState}>Henüz değişiklik kaydı yok.</p>
          ) : (
            <div className={styles.historyList}>
              {data.history.map((h) => (
                <div key={h.id}>
                  <strong>{ENTITY_LABELS[h.entityType] ?? 'Kayıt'}</strong> #{h.entityId} · {HISTORY_ACTION_LABELS[h.action] ?? 'İşlem'} · {h.actorName} ·{' '}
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
