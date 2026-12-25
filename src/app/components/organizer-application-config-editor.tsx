'use client';

import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import type { EventApplicationConfig } from '@/lib/applications/types';
import {
  APPLICATION_CONFIG_LIMITS,
  createClientUid,
  serializeApplicationConfigDraft,
  validateApplicationConfigDraft,
  type ApplicationConfigDraft,
  type ValidationErrors,
} from '@/app/components/organizer-validation';
import styles from '@/app/components/organizer-screens.module.css';

type Props = {
  eventSlug: string;
  initialConfig: EventApplicationConfig;
};

const PRESET_FIELDS = [
  { key: 'githubUrl', label: 'GitHub adresi' },
  { key: 'portfolioUrl', label: 'Portfolyo adresi' },
  { key: 'experienceSummary', label: 'Deneyim özeti' },
  { key: 'toolsUsed', label: 'Kullanılan araçlar' },
  { key: 'motivation', label: 'Katılım motivasyonu' },
] as const;

function buildConfigDraft(config: EventApplicationConfig): ApplicationConfigDraft {
  return {
    facultiesDepartments: config.facultiesDepartments.map((group, fi) => ({
      uid: `faculty-init-${fi}`,
      faculty: group.faculty,
      departments: group.departments.map((name, di) => ({
        uid: `dept-init-${fi}-${di}`,
        name,
      })),
    })),
    fieldConfig: {
      githubUrl: { ...config.fieldConfig.githubUrl },
      portfolioUrl: { ...config.fieldConfig.portfolioUrl },
      experienceSummary: { ...config.fieldConfig.experienceSummary },
      toolsUsed: { ...config.fieldConfig.toolsUsed },
      motivation: { ...config.fieldConfig.motivation },
      customFields: config.fieldConfig.customFields.map((field, ci) => ({
        uid: `custom-init-${ci}`,
        key: field.key,
        keyLocked: true,
        label: field.label,
        required: field.required,
        maxLength: String(field.maxLength),
      })),
    },
  };
}

function clearByPrefix(prev: ValidationErrors, prefixes: string[]): ValidationErrors {
  const keys = Object.keys(prev);
  if (!keys.length) return prev;
  let changed = false;
  const next: ValidationErrors = {};
  for (const key of keys) {
    if (prefixes.some((p) => key === p || key.startsWith(`${p}.`))) {
      changed = true;
    } else {
      next[key] = prev[key];
    }
  }
  return changed ? next : prev;
}

function fieldDomId(baseId: string, key: string): string {
  return `${baseId}-${key.replaceAll('.', '-')}`;
}

export function OrganizerApplicationConfigEditor({ eventSlug, initialConfig }: Props) {
  const router = useRouter();
  const baseId = useId();
  const [draft, setDraft] = useState<ApplicationConfigDraft>(() => buildConfigDraft(initialConfig));
  const [revision, setRevision] = useState(initialConfig.revision);
  const [savedSnapshot, setSavedSnapshot] = useState<string>(() =>
    JSON.stringify(serializeApplicationConfigDraft(buildConfigDraft(initialConfig))),
  );
  const [fieldErrors, setFieldErrors] = useState<ValidationErrors>({});
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [hasConflict, setHasConflict] = useState(false);
  const [busy, setBusy] = useState(false);

  // Silme sonrası odak yönetimi
  const addFacultyBtnRef = useRef<HTMLButtonElement | null>(null);
  const addCustomBtnRef = useRef<HTMLButtonElement | null>(null);
  const facultyTitleRefs = useRef<Map<string, HTMLHeadingElement>>(new Map());
  const deptInputRefs = useRef<Map<string, HTMLInputElement>>(new Map());
  const addDeptBtnRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const customTitleRefs = useRef<Map<string, HTMLHeadingElement>>(new Map());
  const pendingFocusRef = useRef<
    | { type: 'faculty'; uid: string }
    | { type: 'addFaculty' }
    | { type: 'dept'; uid: string; facultyUid: string }
    | { type: 'addDept'; facultyUid: string }
    | { type: 'custom'; uid: string }
    | { type: 'addCustom' }
    | null
  >(null);

  useEffect(() => {
    const target = pendingFocusRef.current;
    if (!target) return;
    pendingFocusRef.current = null;
    if (target.type === 'addFaculty') {
      addFacultyBtnRef.current?.focus();
    } else if (target.type === 'faculty') {
      (facultyTitleRefs.current.get(target.uid) ?? addFacultyBtnRef.current)?.focus();
    } else if (target.type === 'addDept') {
      addDeptBtnRefs.current.get(target.facultyUid)?.focus();
    } else if (target.type === 'dept') {
      (deptInputRefs.current.get(target.uid) ?? addDeptBtnRefs.current.get(target.facultyUid))?.focus();
    } else if (target.type === 'addCustom') {
      addCustomBtnRef.current?.focus();
    } else if (target.type === 'custom') {
      (customTitleRefs.current.get(target.uid) ?? addCustomBtnRef.current)?.focus();
    }
  }, [draft]);

  const isDirty = useMemo(
    () => JSON.stringify(serializeApplicationConfigDraft(draft)) !== savedSnapshot,
    [draft, savedSnapshot],
  );

  useEffect(() => {
    if (!isDirty) return;
    const handleBeforeUnload = (unloadEvent: BeforeUnloadEvent) => {
      unloadEvent.preventDefault();
      unloadEvent.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty]);

  function addFaculty() {
    if (draft.facultiesDepartments.length >= APPLICATION_CONFIG_LIMITS.facultiesMax) return;
    const uid = createClientUid('faculty');
    const deptUid = createClientUid('dept');
    pendingFocusRef.current = { type: 'faculty', uid };
    setDraft((prev) => ({
      ...prev,
      facultiesDepartments: [
        ...prev.facultiesDepartments,
        { uid, faculty: '', departments: [{ uid: deptUid, name: '' }] },
      ],
    }));
    setFieldErrors((prev) => clearByPrefix(prev, ['faculties']));
    setStatusMessage('');
  }

  function removeFaculty(index: number) {
    const nextList = draft.facultiesDepartments.filter((_, idx) => idx !== index);
    pendingFocusRef.current =
      nextList.length === 0
        ? { type: 'addFaculty' }
        : { type: 'faculty', uid: nextList[Math.min(index, nextList.length - 1)].uid };
    setDraft((prev) => ({ ...prev, facultiesDepartments: nextList }));
    setFieldErrors((prev) => clearByPrefix(prev, ['faculties']));
    setStatusMessage('');
  }

  function updateFacultyName(index: number, faculty: string) {
    setDraft((prev) => ({
      ...prev,
      facultiesDepartments: prev.facultiesDepartments.map((group, idx) =>
        idx === index ? { ...group, faculty } : group,
      ),
    }));
    setFieldErrors((prev) => clearByPrefix(prev, ['faculties']));
    setStatusMessage('');
  }

  function addDepartment(facultyIndex: number) {
    const group = draft.facultiesDepartments[facultyIndex];
    if (!group || group.departments.length >= APPLICATION_CONFIG_LIMITS.departmentsMax) return;
    const deptUid = createClientUid('dept');
    pendingFocusRef.current = { type: 'dept', uid: deptUid, facultyUid: group.uid };
    setDraft((prev) => ({
      ...prev,
      facultiesDepartments: prev.facultiesDepartments.map((entry, idx) =>
        idx === facultyIndex
          ? { ...entry, departments: [...entry.departments, { uid: deptUid, name: '' }] }
          : entry,
      ),
    }));
    setFieldErrors((prev) => clearByPrefix(prev, ['faculties']));
    setStatusMessage('');
  }

  function removeDepartment(facultyIndex: number, deptIndex: number) {
    const group = draft.facultiesDepartments[facultyIndex];
    if (!group) return;
    const nextDepts = group.departments.filter((_, idx) => idx !== deptIndex);
    pendingFocusRef.current =
      nextDepts.length === 0
        ? { type: 'addDept', facultyUid: group.uid }
        : {
            type: 'dept',
            uid: nextDepts[Math.min(deptIndex, nextDepts.length - 1)].uid,
            facultyUid: group.uid,
          };
    setDraft((prev) => ({
      ...prev,
      facultiesDepartments: prev.facultiesDepartments.map((entry, idx) =>
        idx === facultyIndex ? { ...entry, departments: nextDepts } : entry,
      ),
    }));
    setFieldErrors((prev) => clearByPrefix(prev, ['faculties']));
    setStatusMessage('');
  }

  function updateDepartmentName(facultyIndex: number, deptIndex: number, name: string) {
    setDraft((prev) => ({
      ...prev,
      facultiesDepartments: prev.facultiesDepartments.map((entry, fIdx) =>
        fIdx === facultyIndex
          ? {
              ...entry,
              departments: entry.departments.map((dept, dIdx) =>
                dIdx === deptIndex ? { ...dept, name } : dept,
              ),
            }
          : entry,
      ),
    }));
    setFieldErrors((prev) => clearByPrefix(prev, ['faculties']));
    setStatusMessage('');
  }

  function togglePresetField(
    key: (typeof PRESET_FIELDS)[number]['key'],
    prop: 'enabled' | 'required',
    checked: boolean,
  ) {
    setDraft((prev) => {
      const current = prev.fieldConfig[key];
      const nextToggle =
        prop === 'enabled'
          ? { enabled: checked, required: checked ? current.required : false }
          : { enabled: current.enabled, required: current.enabled ? checked : false };
      return {
        ...prev,
        fieldConfig: {
          ...prev.fieldConfig,
          [key]: nextToggle,
        },
      };
    });
    setStatusMessage('');
  }

  function addCustomField() {
    if (draft.fieldConfig.customFields.length >= APPLICATION_CONFIG_LIMITS.customFieldsMax) return;
    const uid = createClientUid('custom');
    pendingFocusRef.current = { type: 'custom', uid };
    setDraft((prev) => ({
      ...prev,
      fieldConfig: {
        ...prev.fieldConfig,
        customFields: [
          ...prev.fieldConfig.customFields,
          { uid, key: '', keyLocked: false, label: '', required: false, maxLength: '500' },
        ],
      },
    }));
    setFieldErrors((prev) => clearByPrefix(prev, ['customFields']));
    setStatusMessage('');
  }

  function removeCustomField(index: number) {
    const nextFields = draft.fieldConfig.customFields.filter((_, idx) => idx !== index);
    pendingFocusRef.current =
      nextFields.length === 0
        ? { type: 'addCustom' }
        : { type: 'custom', uid: nextFields[Math.min(index, nextFields.length - 1)].uid };
    setDraft((prev) => ({
      ...prev,
      fieldConfig: {
        ...prev.fieldConfig,
        customFields: nextFields,
      },
    }));
    setFieldErrors((prev) => clearByPrefix(prev, ['customFields']));
    setStatusMessage('');
  }

  function updateCustomField(
    index: number,
    patch: Partial<{ key: string; label: string; required: boolean; maxLength: string }>,
  ) {
    setDraft((prev) => ({
      ...prev,
      fieldConfig: {
        ...prev.fieldConfig,
        customFields: prev.fieldConfig.customFields.map((field, idx) =>
          idx === index ? { ...field, ...patch } : field,
        ),
      },
    }));
    setFieldErrors((prev) => clearByPrefix(prev, ['customFields']));
    setStatusMessage('');
  }

  async function saveConfig(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setStatusMessage('');
    setErrorMessage('');

    const errors = validateApplicationConfigDraft(draft);
    setFieldErrors(errors);
    const errorKeys = Object.keys(errors);
    if (errorKeys.length > 0) {
      setErrorMessage('Lütfen başvuru formu ayarlarındaki işaretli alanları kontrol edin.');
      document.getElementById(fieldDomId(baseId, errorKeys[0]))?.focus();
      return;
    }

    setBusy(true);
    try {
      const payload = { ...serializeApplicationConfigDraft(draft), expectedRevision: revision };
      const response = await fetch(
        `/api/events/${encodeURIComponent(eventSlug)}/application-config`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
      );
      const result = (await response.json()) as {
        config?: EventApplicationConfig;
        error?: { message?: string };
      };
      if (!response.ok || !result.config) {
        setErrorMessage(result.error?.message ?? 'Başvuru formu ayarları kaydedilemedi.');
        setHasConflict(response.status === 409);
        return;
      }
      const nextDraft = buildConfigDraft(result.config);
      setDraft(nextDraft);
      setSavedSnapshot(JSON.stringify(serializeApplicationConfigDraft(nextDraft)));
      setRevision(result.config.revision);
      setFieldErrors({});
      setHasConflict(false);
      setStatusMessage('Fakülte, bölüm ve başvuru alanı ayarları kaydedildi.');
      router.refresh();
    } catch {
      setErrorMessage('Ayarlar kaydedilemedi. Yazdıkların korundu; lütfen tekrar dene.');
    } finally {
      setBusy(false);
    }
  }

  async function loadCurrentConfig() {
    if (busy) return;
    setBusy(true);
    setErrorMessage('');
    try {
      const response = await fetch(
        `/api/organizer/events/${encodeURIComponent(eventSlug)}/application-config`,
        { cache: 'no-store' },
      );
      const result = (await response.json()) as {
        config?: EventApplicationConfig;
        error?: { message?: string };
      };
      if (!response.ok || !result.config) {
        setErrorMessage(result.error?.message ?? 'Güncel başvuru ayarları yüklenemedi.');
        return;
      }
      const nextDraft = buildConfigDraft(result.config);
      setDraft(nextDraft);
      setSavedSnapshot(JSON.stringify(serializeApplicationConfigDraft(nextDraft)));
      setRevision(result.config.revision);
      setFieldErrors({});
      setHasConflict(false);
      setStatusMessage('Güncel başvuru ayarları yüklendi.');
    } catch {
      setErrorMessage('Güncel başvuru ayarları yüklenemedi. Yazdıkların korundu.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={styles.panel} aria-labelledby={`${baseId}-config-title`}>
      <div className={styles.panelHeading}>
        <div>
          <h2 id={`${baseId}-config-title`} className={styles.panelTitle}>
            Başvuru formu ayarları
          </h2>
          <p className={styles.panelDescription}>
            Öğrencilerin başvuru sırasında seçebileceği fakülte ve bölümler ile gösterilecek alanları yönet.
          </p>
        </div>
        <span className={styles.countPill}>
          {draft.facultiesDepartments.length} / {APPLICATION_CONFIG_LIMITS.facultiesMax} fakülte
        </span>
      </div>
      {hasConflict && (
        <div className={styles.bannerError} role="alert">
          <p>{errorMessage}</p>
          <button className={styles.btnSecondary} type="button" onClick={loadCurrentConfig} disabled={busy}>
            Güncel ayarları yükle
          </button>
        </div>
      )}

      <form className={styles.stack} onSubmit={saveConfig} noValidate>
        {/* 1. Fakülte ve bölüm listesi */}
        <div className={styles.listGroup}>
          <div className={styles.listGroupHeader}>
            <div>
              <h3 className={styles.listGroupTitle}>Fakülte ve bölüm listesi</h3>
              <p className={styles.fieldHelp}>
                En az bir fakülte ve her fakülte altında en az bir bölüm bulunmalıdır.
              </p>
            </div>
          </div>

          {fieldErrors.faculties && (
            <p id={fieldDomId(baseId, 'faculties')} className={styles.fieldError}>
              {fieldErrors.faculties}
            </p>
          )}

          {draft.facultiesDepartments.length === 0 ? (
            <div className={styles.emptyState}>
              <p className={styles.emptyStateText}>Henüz fakülte eklenmedi.</p>
            </div>
          ) : (
            <div className={styles.listItems}>
              {draft.facultiesDepartments.map((group, fi) => {
                const facultySummary = group.faculty.trim() || 'Yeni fakülte';
                const facultyInputId = fieldDomId(baseId, `faculties.${fi}.faculty`);
                const facultyErr = fieldErrors[`faculties.${fi}.faculty`];
                const deptsErr = fieldErrors[`faculties.${fi}.departments`];
                const groupTitleId = `${baseId}-faculty-title-${group.uid}`;
                return (
                  <div
                    key={group.uid}
                    className={styles.facultyCard}
                    role="group"
                    aria-labelledby={groupTitleId}
                  >
                    <div className={styles.itemCardHeader}>
                      <h4
                        id={groupTitleId}
                        tabIndex={-1}
                        className={styles.itemCardTitle}
                        ref={(node) => {
                          if (node) facultyTitleRefs.current.set(group.uid, node);
                          else facultyTitleRefs.current.delete(group.uid);
                        }}
                      >
                        {facultySummary}
                      </h4>
                      <button
                        type="button"
                        className={styles.btnDanger}
                        disabled={busy}
                        onClick={() => removeFaculty(fi)}
                        aria-label={`${facultySummary} fakültesini sil`}
                      >
                        Fakülteyi sil
                      </button>
                    </div>

                    <div className={styles.field}>
                      <label className={styles.fieldLabel} htmlFor={facultyInputId}>
                        Fakülte / yüksekokul adı
                      </label>
                      <input
                        id={facultyInputId}
                        className={styles.input}
                        maxLength={APPLICATION_CONFIG_LIMITS.facultyNameMax}
                        value={group.faculty}
                        onChange={(e) => updateFacultyName(fi, e.target.value)}
                        aria-invalid={Boolean(facultyErr)}
                        aria-describedby={facultyErr ? `${facultyInputId}-err` : undefined}
                        disabled={busy}
                        placeholder="Örn. Mühendislik Fakültesi"
                      />
                      {facultyErr && (
                        <p id={`${facultyInputId}-err`} className={styles.fieldError}>
                          {facultyErr}
                        </p>
                      )}
                    </div>

                    <div className={styles.departmentList}>
                      <span className={styles.fieldLabel}>
                        Bölümler ({group.departments.length} / {APPLICATION_CONFIG_LIMITS.departmentsMax})
                      </span>
                      {deptsErr && (
                        <p id={fieldDomId(baseId, `faculties.${fi}.departments`)} className={styles.fieldError}>
                          {deptsErr}
                        </p>
                      )}
                      {group.departments.map((dept, di) => {
                        const deptInputId = fieldDomId(baseId, `faculties.${fi}.departments.${di}`);
                        const deptErr = fieldErrors[`faculties.${fi}.departments.${di}`];
                        return (
                          <div key={dept.uid} className={styles.departmentRow}>
                            <div className={styles.field}>
                              <label className="sr-only" htmlFor={deptInputId}>
                                {facultySummary} bölüm adı
                              </label>
                              <input
                                id={deptInputId}
                                ref={(node) => {
                                  if (node) deptInputRefs.current.set(dept.uid, node);
                                  else deptInputRefs.current.delete(dept.uid);
                                }}
                                className={styles.input}
                                maxLength={APPLICATION_CONFIG_LIMITS.departmentNameMax}
                                value={dept.name}
                                onChange={(e) => updateDepartmentName(fi, di, e.target.value)}
                                aria-invalid={Boolean(deptErr)}
                                aria-describedby={deptErr ? `${deptInputId}-err` : undefined}
                                disabled={busy}
                                placeholder="Bölüm adı"
                              />
                              {deptErr && (
                                <p id={`${deptInputId}-err`} className={styles.fieldError}>
                                  {deptErr}
                                </p>
                              )}
                            </div>
                            <button
                              type="button"
                              className={`${styles.btnDanger} ${styles.departmentRemoveBtn}`}
                              disabled={busy}
                              onClick={() => removeDepartment(fi, di)}
                              aria-label={`${dept.name.trim() || 'Bölüm'} bölümünü sil`}
                            >
                              Sil
                            </button>
                          </div>
                        );
                      })}
                      <div>
                        <button
                          ref={(node) => {
                            if (node) addDeptBtnRefs.current.set(group.uid, node);
                            else addDeptBtnRefs.current.delete(group.uid);
                          }}
                          type="button"
                          className={styles.btnSmall}
                          disabled={
                            busy ||
                            group.departments.length >= APPLICATION_CONFIG_LIMITS.departmentsMax
                          }
                          onClick={() => addDepartment(fi)}
                        >
                          Bölüm ekle
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div>
            <button
              ref={addFacultyBtnRef}
              type="button"
              className={styles.btnSecondary}
              disabled={
                busy || draft.facultiesDepartments.length >= APPLICATION_CONFIG_LIMITS.facultiesMax
              }
              onClick={addFaculty}
            >
              Fakülte ekle
            </button>
          </div>
        </div>

        <hr className={styles.listDivider} />

        {/* 2. Hazır alanlar */}
        <div className={styles.listGroup}>
          <div className={styles.listGroupHeader}>
            <div>
              <h3 className={styles.listGroupTitle}>Hazır başvuru alanları</h3>
              <p className={styles.fieldHelp}>
                Gösterilmeyen alanlar otomatik olarak isteğe bağlı olur.
              </p>
            </div>
          </div>
          <div className={styles.presetFieldTable}>
            {PRESET_FIELDS.map(({ key, label }) => {
              const toggle = draft.fieldConfig[key];
              return (
                <div key={key} className={styles.presetFieldRow}>
                  <span className={styles.presetFieldName}>{label}</span>
                  <div className={styles.presetFieldToggles}>
                    <label className={styles.inlineToggle}>
                      <input
                        type="checkbox"
                        checked={toggle.enabled}
                        onChange={(e) => togglePresetField(key, 'enabled', e.target.checked)}
                        disabled={busy}
                      />
                      <span>Göster</span>
                    </label>
                    <label
                      className={`${styles.inlineToggle}${
                        !toggle.enabled ? ` ${styles.inlineToggleDisabled}` : ''
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={toggle.required}
                        onChange={(e) => togglePresetField(key, 'required', e.target.checked)}
                        disabled={busy || !toggle.enabled}
                      />
                      <span>Zorunlu</span>
                    </label>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <hr className={styles.listDivider} />

        {/* 3. Özel alanlar */}
        <div className={styles.listGroup}>
          <div className={styles.listGroupHeader}>
            <div>
              <h3 className={styles.listGroupTitle}>Özel başvuru alanları</h3>
              <p className={styles.fieldHelp}>
                Ek sorular tanımla. Mevcut alanların anahtarları kayıtlı başvurularla eşleştiği için değiştirilemez.
              </p>
            </div>
            <span className={styles.countPill}>
              {draft.fieldConfig.customFields.length} / {APPLICATION_CONFIG_LIMITS.customFieldsMax}
            </span>
          </div>

          {fieldErrors.customFields && (
            <p id={fieldDomId(baseId, 'customFields')} className={styles.fieldError}>
              {fieldErrors.customFields}
            </p>
          )}

          {draft.fieldConfig.customFields.length === 0 ? (
            <div className={styles.emptyState}>
              <p className={styles.emptyStateText}>Henüz özel başvuru alanı eklenmedi.</p>
            </div>
          ) : (
            <div className={styles.listItems}>
              {draft.fieldConfig.customFields.map((field, ci) => {
                const summary = field.label.trim() || field.key.trim() || 'Yeni özel alan';
                const keyId = fieldDomId(baseId, `customFields.${ci}.key`);
                const labelId = fieldDomId(baseId, `customFields.${ci}.label`);
                const maxLenId = fieldDomId(baseId, `customFields.${ci}.maxLength`);
                const keyErr = fieldErrors[`customFields.${ci}.key`];
                const labelErr = fieldErrors[`customFields.${ci}.label`];
                const maxLenErr = fieldErrors[`customFields.${ci}.maxLength`];
                const titleId = `${baseId}-custom-title-${field.uid}`;
                return (
                  <div
                    key={field.uid}
                    className={styles.itemCard}
                    role="group"
                    aria-labelledby={titleId}
                  >
                    <div className={styles.itemCardHeader}>
                      <h4
                        id={titleId}
                        tabIndex={-1}
                        className={styles.itemCardTitle}
                        ref={(node) => {
                          if (node) customTitleRefs.current.set(field.uid, node);
                          else customTitleRefs.current.delete(field.uid);
                        }}
                      >
                        {summary}
                      </h4>
                      <button
                        type="button"
                        className={styles.btnDanger}
                        disabled={busy}
                        onClick={() => removeCustomField(ci)}
                        aria-label={`${summary} özel alanını sil`}
                      >
                        Sil
                      </button>
                    </div>

                    <div className={styles.fieldGridThree}>
                      <div className={styles.field}>
                        <label className={styles.fieldLabel} htmlFor={keyId}>Alan anahtarı</label>
                        <input
                          id={keyId}
                          className={`${styles.input} ${styles.monoInput}`}
                          maxLength={APPLICATION_CONFIG_LIMITS.customKeyMax}
                          value={field.key}
                          readOnly={field.keyLocked}
                          onChange={(e) => {
                            if (field.keyLocked) return;
                            updateCustomField(ci, { key: e.target.value });
                          }}
                          aria-invalid={Boolean(keyErr)}
                          aria-describedby={keyErr ? `${keyId}-err` : `${keyId}-help`}
                          disabled={busy}
                          placeholder="ornek_alan"
                        />
                        {keyErr ? (
                          <p id={`${keyId}-err`} className={styles.fieldError}>{keyErr}</p>
                        ) : (
                          <p id={`${keyId}-help`} className={styles.fieldHelp}>
                            {field.keyLocked
                              ? 'Mevcut anahtar değiştirilemez.'
                              : 'Küçük harfle başlayın; yalnızca a-z, 0-9 ve _ kullanın.'}
                          </p>
                        )}
                      </div>

                      <div className={styles.field}>
                        <label className={styles.fieldLabel} htmlFor={labelId}>Alan etiketi</label>
                        <input
                          id={labelId}
                          className={styles.input}
                          maxLength={APPLICATION_CONFIG_LIMITS.customLabelMax}
                          value={field.label}
                          onChange={(e) => updateCustomField(ci, { label: e.target.value })}
                          aria-invalid={Boolean(labelErr)}
                          aria-describedby={labelErr ? `${labelId}-err` : undefined}
                          disabled={busy}
                          placeholder="Örn. Takım adı"
                        />
                        {labelErr && (
                          <p id={`${labelId}-err`} className={styles.fieldError}>{labelErr}</p>
                        )}
                      </div>

                      <div className={styles.field}>
                        <label className={styles.fieldLabel} htmlFor={maxLenId}>
                          En fazla karakter
                        </label>
                        <input
                          id={maxLenId}
                          className={styles.input}
                          type="number"
                          inputMode="numeric"
                          min={APPLICATION_CONFIG_LIMITS.customMaxLengthMin}
                          max={APPLICATION_CONFIG_LIMITS.customMaxLengthMax}
                          step={1}
                          value={field.maxLength}
                          onChange={(e) => updateCustomField(ci, { maxLength: e.target.value })}
                          aria-invalid={Boolean(maxLenErr)}
                          aria-describedby={maxLenErr ? `${maxLenId}-err` : undefined}
                          disabled={busy}
                        />
                        {maxLenErr && (
                          <p id={`${maxLenId}-err`} className={styles.fieldError}>{maxLenErr}</p>
                        )}
                      </div>
                    </div>

                    <div>
                      <label className={styles.inlineToggle}>
                        <input
                          type="checkbox"
                          checked={field.required}
                          onChange={(e) => updateCustomField(ci, { required: e.target.checked })}
                          disabled={busy}
                        />
                        <span>Bu alan zorunlu olsun</span>
                      </label>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div>
            <button
              ref={addCustomBtnRef}
              type="button"
              className={styles.btnSecondary}
              disabled={
                busy ||
                draft.fieldConfig.customFields.length >= APPLICATION_CONFIG_LIMITS.customFieldsMax
              }
              onClick={addCustomField}
            >
              Özel alan ekle
            </button>
          </div>
        </div>

        {/* Kayıt satırı */}
        <div className={styles.stickySaveBar}>
          <div className={styles.saveBarStatus}>
            <span
              className={`${styles.saveBarIndicator}${isDirty ? ` ${styles.saveBarIndicatorDirty}` : ''}`}
            >
              <span
                className={`${styles.statusDot}${isDirty ? ` ${styles.statusDotDirty}` : ''}`}
                aria-hidden="true"
              />
              {isDirty ? 'Kaydedilmemiş form ayarları var' : 'Form ayarları güncel'}
            </span>
            {statusMessage && (
              <p className={styles.bannerSuccess} role="status">{statusMessage}</p>
            )}
            {errorMessage && !hasConflict && (
              <p className={styles.bannerError} role="alert">{errorMessage}</p>
            )}
          </div>
          <div className={styles.saveBarActions}>
            <button className={styles.btnPrimary} type="submit" disabled={busy}>
              {busy ? 'Kaydediliyor…' : 'Form ayarlarını kaydet'}
            </button>
          </div>
        </div>
      </form>
    </section>
  );
}
