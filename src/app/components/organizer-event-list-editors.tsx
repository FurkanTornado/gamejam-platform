'use client';

import { useEffect, useId, useRef, type ReactNode } from 'react';
import type {
  EventCalendarItem,
  EventFaq,
  EventPerson,
  EventSponsor,
  EventStage,
} from '@/lib/events/event';
import {
  EVENT_LIMITS,
  createClientUid,
  moveListItem,
  type ValidationErrors,
} from '@/app/components/organizer-validation';
import styles from '@/app/components/organizer-screens.module.css';

type UidItem<T> = T & { uid: string };
export type CategoryDraftItem = { uid: string; name: string; capacity: string };

type RepeatableListProps<T extends { uid: string }> = {
  title: string;
  description: string;
  itemNoun: string;
  addLabel: string;
  emptyText: string;
  maxItems: number;
  items: T[];
  sectionError?: string;
  disabled: boolean;
  onChange: (nextItems: T[]) => void;
  createEmpty: () => T;
  getSummary: (item: T) => string;
  renderFields: (item: T, index: number, update: (patch: Partial<T>) => void) => ReactNode;
};

type FocusTarget =
  | { type: 'row'; uid: string }
  | { type: 'move'; uid: string; direction: -1 | 1 }
  | { type: 'add' };

function RepeatableListSection<T extends { uid: string }>({
  title,
  description,
  itemNoun,
  addLabel,
  emptyText,
  maxItems,
  items,
  sectionError,
  disabled,
  onChange,
  createEmpty,
  getSummary,
  renderFields,
}: RepeatableListProps<T>) {
  const headingId = useId();
  const addButtonRef = useRef<HTMLButtonElement | null>(null);
  const rowTitleRefs = useRef<Map<string, HTMLHeadingElement>>(new Map());
  const moveButtonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const pendingFocusRef = useRef<FocusTarget | null>(null);

  useEffect(() => {
    const target = pendingFocusRef.current;
    if (!target) return;
    pendingFocusRef.current = null;

    if (target.type === 'add') {
      addButtonRef.current?.focus();
      return;
    }
    if (target.type === 'row') {
      const node = rowTitleRefs.current.get(target.uid);
      if (node) {
        node.focus();
      } else {
        addButtonRef.current?.focus();
      }
      return;
    }
    const moveKey = `${target.uid}:${target.direction}`;
    const btn = moveButtonRefs.current.get(moveKey);
    if (btn && !btn.disabled) {
      btn.focus();
      return;
    }
    const oppositeKey = `${target.uid}:${target.direction === -1 ? 1 : -1}`;
    const oppositeBtn = moveButtonRefs.current.get(oppositeKey);
    if (oppositeBtn && !oppositeBtn.disabled) {
      oppositeBtn.focus();
      return;
    }
    rowTitleRefs.current.get(target.uid)?.focus();
  }, [items]);

  function handleAdd() {
    if (items.length >= maxItems) return;
    const nextItem = createEmpty();
    pendingFocusRef.current = { type: 'row', uid: nextItem.uid };
    onChange([...items, nextItem]);
  }

  function handleRemove(index: number) {
    const nextItems = items.filter((_, idx) => idx !== index);
    if (nextItems.length === 0) {
      pendingFocusRef.current = { type: 'add' };
    } else {
      const focusItem = nextItems[Math.min(index, nextItems.length - 1)];
      pendingFocusRef.current = { type: 'row', uid: focusItem.uid };
    }
    onChange(nextItems);
  }

  function handleMove(index: number, direction: -1 | 1) {
    const moved = items[index];
    if (!moved) return;
    const nextItems = moveListItem(items, index, direction);
    if (nextItems === items) return;
    pendingFocusRef.current = { type: 'move', uid: moved.uid, direction };
    onChange(nextItems);
  }

  function handleUpdate(index: number, patch: Partial<T>) {
    onChange(items.map((item, idx) => (idx === index ? { ...item, ...patch } : item)));
  }

  return (
    <div className={styles.listGroup} role="region" aria-labelledby={headingId}>
      <div className={styles.listGroupHeader}>
        <div>
          <h3 id={headingId} className={styles.listGroupTitle}>{title}</h3>
          <p className={styles.fieldHelp}>{description}</p>
        </div>
        <span className={styles.countPill}>
          {items.length} / {maxItems}
        </span>
      </div>

      {sectionError && <p className={styles.fieldError}>{sectionError}</p>}

      {items.length === 0 ? (
        <div className={styles.emptyState}>
          <p className={styles.emptyStateText}>{emptyText}</p>
        </div>
      ) : (
        <div className={styles.listItems}>
          {items.map((item, index) => {
            const summary = getSummary(item).trim() || `Yeni ${itemNoun}`;
            const itemTitleId = `${headingId}-item-${item.uid}`;
            return (
              <div
                key={item.uid}
                className={styles.itemCard}
                role="group"
                aria-labelledby={itemTitleId}
              >
                <div className={styles.itemCardHeader}>
                  <h4
                    id={itemTitleId}
                    tabIndex={-1}
                    className={styles.itemCardTitle}
                    ref={(node) => {
                      if (node) rowTitleRefs.current.set(item.uid, node);
                      else rowTitleRefs.current.delete(item.uid);
                    }}
                  >
                    {summary}
                  </h4>
                  <div className={styles.itemActions}>
                    <button
                      type="button"
                      className={styles.btnSmall}
                      ref={(node) => {
                        if (node) moveButtonRefs.current.set(`${item.uid}:-1`, node);
                        else moveButtonRefs.current.delete(`${item.uid}:-1`);
                      }}
                      disabled={disabled || index === 0}
                      onClick={() => handleMove(index, -1)}
                      aria-label={`${summary} kaydını yukarı taşı`}
                    >
                      Yukarı
                    </button>
                    <button
                      type="button"
                      className={styles.btnSmall}
                      ref={(node) => {
                        if (node) moveButtonRefs.current.set(`${item.uid}:1`, node);
                        else moveButtonRefs.current.delete(`${item.uid}:1`);
                      }}
                      disabled={disabled || index === items.length - 1}
                      onClick={() => handleMove(index, 1)}
                      aria-label={`${summary} kaydını aşağı taşı`}
                    >
                      Aşağı
                    </button>
                    <button
                      type="button"
                      className={styles.btnDanger}
                      disabled={disabled}
                      onClick={() => handleRemove(index)}
                      aria-label={`${summary} kaydını sil`}
                    >
                      Sil
                    </button>
                  </div>
                </div>

                {renderFields(item, index, (patch) => handleUpdate(index, patch))}
              </div>
            );
          })}
        </div>
      )}

      <div>
        <button
          ref={addButtonRef}
          type="button"
          className={styles.btnSecondary}
          disabled={disabled || items.length >= maxItems}
          onClick={handleAdd}
        >
          {addLabel}
        </button>
      </div>
    </div>
  );
}

type CommonListProps<T> = {
  idPrefix: string;
  items: T[];
  errors: ValidationErrors;
  disabled: boolean;
  onChange: (nextItems: T[]) => void;
};

export function StagesEditor({
  idPrefix,
  items,
  errors,
  disabled,
  onChange,
}: CommonListProps<UidItem<EventStage>>) {
  return (
    <RepeatableListSection
      title="Etkinlik aşamaları"
      description="Ziyaretçi sayfasında zaman çizelgesi olarak gösterilir."
      itemNoun="aşama"
      addLabel="Aşama ekle"
      emptyText="Henüz aşama eklenmedi. İstersen kayıt, geliştirme ve sunum gibi aşamaları ekleyebilirsin."
      maxItems={EVENT_LIMITS.stagesMax}
      items={items}
      sectionError={errors.stages}
      disabled={disabled}
      onChange={onChange}
      createEmpty={() => ({ uid: createClientUid('stage'), name: '', startDate: '', endDate: '' })}
      getSummary={(item) => item.name}
      renderFields={(item, index, update) => {
        const nameId = `${idPrefix}-stages-${index}-name`;
        const startId = `${idPrefix}-stages-${index}-startDate`;
        const endId = `${idPrefix}-stages-${index}-endDate`;
        const nameErr = errors[`stages.${index}.name`];
        const startErr = errors[`stages.${index}.startDate`];
        const endErr = errors[`stages.${index}.endDate`];
        return (
          <div className={styles.fieldGridThree}>
            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor={nameId}>Aşama adı</label>
              <input
                id={nameId}
                className={styles.input}
                maxLength={EVENT_LIMITS.stageNameMax}
                value={item.name}
                onChange={(e) => update({ name: e.target.value })}
                aria-invalid={Boolean(nameErr)}
                aria-describedby={nameErr ? `${nameId}-err` : undefined}
                disabled={disabled}
                placeholder="Örn. Tema açıklaması"
              />
              {nameErr && <p id={`${nameId}-err`} className={styles.fieldError}>{nameErr}</p>}
            </div>
            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor={startId}>Başlangıç tarihi</label>
              <input
                id={startId}
                className={styles.input}
                type="date"
                value={item.startDate}
                onChange={(e) => update({ startDate: e.target.value })}
                aria-invalid={Boolean(startErr)}
                aria-describedby={startErr ? `${startId}-err` : undefined}
                disabled={disabled}
              />
              {startErr && <p id={`${startId}-err`} className={styles.fieldError}>{startErr}</p>}
            </div>
            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor={endId}>Bitiş tarihi</label>
              <input
                id={endId}
                className={styles.input}
                type="date"
                value={item.endDate}
                onChange={(e) => update({ endDate: e.target.value })}
                aria-invalid={Boolean(endErr)}
                aria-describedby={endErr ? `${endId}-err` : undefined}
                disabled={disabled}
              />
              {endErr && <p id={`${endId}-err`} className={styles.fieldError}>{endErr}</p>}
            </div>
          </div>
        );
      }}
    />
  );
}

export function CategoriesEditor({
  idPrefix,
  items,
  errors,
  disabled,
  onChange,
}: CommonListProps<CategoryDraftItem>) {
  return (
    <RepeatableListSection
      title="Kategoriler ve kontenjan"
      description="Başvuru formunda ve etkinlik sayfasında yer alan katılımcı kategorileri."
      itemNoun="kategori"
      addLabel="Kategori ekle"
      emptyText="Henüz kategori eklenmedi. Kontenjan tanımlamak için ilk kategoriyi ekleyebilirsin."
      maxItems={EVENT_LIMITS.categoriesMax}
      items={items}
      sectionError={errors.categories}
      disabled={disabled}
      onChange={onChange}
      createEmpty={() => ({ uid: createClientUid('category'), name: '', capacity: '' })}
      getSummary={(item) => item.name}
      renderFields={(item, index, update) => {
        const nameId = `${idPrefix}-categories-${index}-name`;
        const capId = `${idPrefix}-categories-${index}-capacity`;
        const nameErr = errors[`categories.${index}.name`];
        const capErr = errors[`categories.${index}.capacity`];
        return (
          <div className={styles.fieldGrid}>
            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor={nameId}>Kategori adı</label>
              <input
                id={nameId}
                className={styles.input}
                maxLength={EVENT_LIMITS.categoryNameMax}
                value={item.name}
                onChange={(e) => update({ name: e.target.value })}
                aria-invalid={Boolean(nameErr)}
                aria-describedby={nameErr ? `${nameId}-err` : undefined}
                disabled={disabled}
                placeholder="Örn. Yazılım"
              />
              {nameErr && <p id={`${nameId}-err`} className={styles.fieldError}>{nameErr}</p>}
            </div>
            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor={capId}>Kontenjan</label>
              <input
                id={capId}
                className={styles.input}
                type="number"
                inputMode="numeric"
                min={EVENT_LIMITS.categoryCapacityMin}
                max={EVENT_LIMITS.categoryCapacityMax}
                step={1}
                value={item.capacity}
                onChange={(e) => update({ capacity: e.target.value })}
                aria-invalid={Boolean(capErr)}
                aria-describedby={capErr ? `${capId}-err` : undefined}
                disabled={disabled}
                placeholder="0 – 100000"
              />
              {capErr && <p id={`${capId}-err`} className={styles.fieldError}>{capErr}</p>}
            </div>
          </div>
        );
      }}
    />
  );
}

export function CalendarEditor({
  idPrefix,
  items,
  errors,
  disabled,
  onChange,
}: CommonListProps<UidItem<EventCalendarItem>>) {
  return (
    <RepeatableListSection
      title="Takvim"
      description="Açılış, atölye, teslim ve ödül töreni gibi önemli tarihler."
      itemNoun="takvim kaydı"
      addLabel="Takvim kaydı ekle"
      emptyText="Henüz takvim kaydı eklenmedi."
      maxItems={EVENT_LIMITS.calendarMax}
      items={items}
      sectionError={errors.calendar}
      disabled={disabled}
      onChange={onChange}
      createEmpty={() => ({ uid: createClientUid('calendar'), label: '', date: '', details: '' })}
      getSummary={(item) => item.label}
      renderFields={(item, index, update) => {
        const labelId = `${idPrefix}-calendar-${index}-label`;
        const dateId = `${idPrefix}-calendar-${index}-date`;
        const detailsId = `${idPrefix}-calendar-${index}-details`;
        const labelErr = errors[`calendar.${index}.label`];
        const dateErr = errors[`calendar.${index}.date`];
        const detailsErr = errors[`calendar.${index}.details`];
        return (
          <div className={styles.fieldGrid}>
            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor={labelId}>Başlık</label>
              <input
                id={labelId}
                className={styles.input}
                maxLength={EVENT_LIMITS.calendarLabelMax}
                value={item.label}
                onChange={(e) => update({ label: e.target.value })}
                aria-invalid={Boolean(labelErr)}
                aria-describedby={labelErr ? `${labelId}-err` : undefined}
                disabled={disabled}
                placeholder="Örn. Açılış konuşması"
              />
              {labelErr && <p id={`${labelId}-err`} className={styles.fieldError}>{labelErr}</p>}
            </div>
            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor={dateId}>Tarih</label>
              <input
                id={dateId}
                className={styles.input}
                type="date"
                value={item.date}
                onChange={(e) => update({ date: e.target.value })}
                aria-invalid={Boolean(dateErr)}
                aria-describedby={dateErr ? `${dateId}-err` : undefined}
                disabled={disabled}
              />
              {dateErr && <p id={`${dateId}-err`} className={styles.fieldError}>{dateErr}</p>}
            </div>
            <div className={`${styles.field} ${styles.fieldWide}`}>
              <label className={styles.fieldLabel} htmlFor={detailsId}>
                Açıklama <span className={styles.optionalHint}>(isteğe bağlı)</span>
              </label>
              <textarea
                id={detailsId}
                className={styles.textarea}
                rows={2}
                maxLength={EVENT_LIMITS.calendarDetailsMax}
                value={item.details}
                onChange={(e) => update({ details: e.target.value })}
                aria-invalid={Boolean(detailsErr)}
                aria-describedby={detailsErr ? `${detailsId}-err` : undefined}
                disabled={disabled}
              />
              {detailsErr && <p id={`${detailsId}-err`} className={styles.fieldError}>{detailsErr}</p>}
            </div>
          </div>
        );
      }}
    />
  );
}

export function PeopleEditor({
  idPrefix,
  fieldKey,
  title,
  description,
  itemNoun,
  addLabel,
  emptyText,
  maxItems,
  items,
  errors,
  disabled,
  onChange,
}: CommonListProps<UidItem<EventPerson>> & {
  fieldKey: 'organizers' | 'instructors';
  title: string;
  description: string;
  itemNoun: string;
  addLabel: string;
  emptyText: string;
  maxItems: number;
}) {
  return (
    <RepeatableListSection
      title={title}
      description={description}
      itemNoun={itemNoun}
      addLabel={addLabel}
      emptyText={emptyText}
      maxItems={maxItems}
      items={items}
      sectionError={errors[fieldKey]}
      disabled={disabled}
      onChange={onChange}
      createEmpty={() => ({ uid: createClientUid(fieldKey), name: '', role: '', bio: '' })}
      getSummary={(item) => item.name}
      renderFields={(item, index, update) => {
        const nameId = `${idPrefix}-${fieldKey}-${index}-name`;
        const roleId = `${idPrefix}-${fieldKey}-${index}-role`;
        const bioId = `${idPrefix}-${fieldKey}-${index}-bio`;
        const nameErr = errors[`${fieldKey}.${index}.name`];
        const roleErr = errors[`${fieldKey}.${index}.role`];
        const bioErr = errors[`${fieldKey}.${index}.bio`];
        return (
          <div className={styles.fieldGrid}>
            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor={nameId}>Ad soyad</label>
              <input
                id={nameId}
                className={styles.input}
                maxLength={EVENT_LIMITS.personNameMax}
                value={item.name}
                onChange={(e) => update({ name: e.target.value })}
                aria-invalid={Boolean(nameErr)}
                aria-describedby={nameErr ? `${nameId}-err` : undefined}
                disabled={disabled}
              />
              {nameErr && <p id={`${nameId}-err`} className={styles.fieldError}>{nameErr}</p>}
            </div>
            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor={roleId}>
                Görev <span className={styles.optionalHint}>(isteğe bağlı)</span>
              </label>
              <input
                id={roleId}
                className={styles.input}
                maxLength={EVENT_LIMITS.personRoleMax}
                value={item.role}
                onChange={(e) => update({ role: e.target.value })}
                aria-invalid={Boolean(roleErr)}
                aria-describedby={roleErr ? `${roleId}-err` : undefined}
                disabled={disabled}
              />
              {roleErr && <p id={`${roleId}-err`} className={styles.fieldError}>{roleErr}</p>}
            </div>
            <div className={`${styles.field} ${styles.fieldWide}`}>
              <label className={styles.fieldLabel} htmlFor={bioId}>
                Kısa tanıtım <span className={styles.optionalHint}>(isteğe bağlı)</span>
              </label>
              <textarea
                id={bioId}
                className={styles.textarea}
                rows={2}
                maxLength={EVENT_LIMITS.personBioMax}
                value={item.bio}
                onChange={(e) => update({ bio: e.target.value })}
                aria-invalid={Boolean(bioErr)}
                aria-describedby={bioErr ? `${bioId}-err` : undefined}
                disabled={disabled}
              />
              {bioErr && <p id={`${bioId}-err`} className={styles.fieldError}>{bioErr}</p>}
            </div>
          </div>
        );
      }}
    />
  );
}

export function SponsorsEditor({
  idPrefix,
  items,
  errors,
  disabled,
  onChange,
}: CommonListProps<UidItem<EventSponsor>>) {
  return (
    <RepeatableListSection
      title="Sponsorlar ve destekçiler"
      description="Logo yolu isteğe bağlıdır; web sitesi adresi https:// ile başlamalıdır."
      itemNoun="sponsor"
      addLabel="Sponsor ekle"
      emptyText="Henüz sponsor veya destekçi eklenmedi."
      maxItems={EVENT_LIMITS.sponsorsMax}
      items={items}
      sectionError={errors.sponsors}
      disabled={disabled}
      onChange={onChange}
      createEmpty={() => ({ uid: createClientUid('sponsor'), name: '', logoPath: '', website: '' })}
      getSummary={(item) => item.name}
      renderFields={(item, index, update) => {
        const nameId = `${idPrefix}-sponsors-${index}-name`;
        const logoId = `${idPrefix}-sponsors-${index}-logoPath`;
        const webId = `${idPrefix}-sponsors-${index}-website`;
        const nameErr = errors[`sponsors.${index}.name`];
        const logoErr = errors[`sponsors.${index}.logoPath`];
        const webErr = errors[`sponsors.${index}.website`];
        return (
          <div className={styles.fieldGridThree}>
            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor={nameId}>Sponsor adı</label>
              <input
                id={nameId}
                className={styles.input}
                maxLength={EVENT_LIMITS.sponsorNameMax}
                value={item.name}
                onChange={(e) => update({ name: e.target.value })}
                aria-invalid={Boolean(nameErr)}
                aria-describedby={nameErr ? `${nameId}-err` : undefined}
                disabled={disabled}
              />
              {nameErr && <p id={`${nameId}-err`} className={styles.fieldError}>{nameErr}</p>}
            </div>
            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor={logoId}>
                Logo dosya yolu <span className={styles.optionalHint}>(isteğe bağlı)</span>
              </label>
              <input
                id={logoId}
                className={styles.input}
                maxLength={EVENT_LIMITS.assetPathMax}
                value={item.logoPath}
                onChange={(e) => update({ logoPath: e.target.value })}
                aria-invalid={Boolean(logoErr)}
                aria-describedby={logoErr ? `${logoId}-err` : undefined}
                disabled={disabled}
                placeholder="/events/sponsor.svg"
              />
              {logoErr && <p id={`${logoId}-err`} className={styles.fieldError}>{logoErr}</p>}
            </div>
            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor={webId}>
                Web sitesi <span className={styles.optionalHint}>(isteğe bağlı)</span>
              </label>
              <input
                id={webId}
                className={styles.input}
                type="url"
                maxLength={EVENT_LIMITS.sponsorWebsiteMax}
                value={item.website}
                onChange={(e) => update({ website: e.target.value })}
                aria-invalid={Boolean(webErr)}
                aria-describedby={webErr ? `${webId}-err` : undefined}
                disabled={disabled}
                placeholder="https://ornek.test"
              />
              {webErr && <p id={`${webId}-err`} className={styles.fieldError}>{webErr}</p>}
            </div>
          </div>
        );
      }}
    />
  );
}

export function FaqsEditor({
  idPrefix,
  items,
  errors,
  disabled,
  onChange,
}: CommonListProps<UidItem<EventFaq>>) {
  return (
    <RepeatableListSection
      title="Sık sorulan sorular"
      description="Etkinlik sayfasının altında açılır sorular olarak gösterilir."
      itemNoun="soru"
      addLabel="Soru ekle"
      emptyText="Henüz soru eklenmedi. Katılımcıların sık sorduğu soruları ekleyebilirsin."
      maxItems={EVENT_LIMITS.faqsMax}
      items={items}
      sectionError={errors.faqs}
      disabled={disabled}
      onChange={onChange}
      createEmpty={() => ({ uid: createClientUid('faq'), question: '', answer: '' })}
      getSummary={(item) => item.question}
      renderFields={(item, index, update) => {
        const qId = `${idPrefix}-faqs-${index}-question`;
        const aId = `${idPrefix}-faqs-${index}-answer`;
        const qErr = errors[`faqs.${index}.question`];
        const aErr = errors[`faqs.${index}.answer`];
        return (
          <div className={styles.fieldGrid}>
            <div className={`${styles.field} ${styles.fieldWide}`}>
              <label className={styles.fieldLabel} htmlFor={qId}>Soru</label>
              <input
                id={qId}
                className={styles.input}
                maxLength={EVENT_LIMITS.faqQuestionMax}
                value={item.question}
                onChange={(e) => update({ question: e.target.value })}
                aria-invalid={Boolean(qErr)}
                aria-describedby={qErr ? `${qId}-err` : undefined}
                disabled={disabled}
              />
              {qErr && <p id={`${qId}-err`} className={styles.fieldError}>{qErr}</p>}
            </div>
            <div className={`${styles.field} ${styles.fieldWide}`}>
              <label className={styles.fieldLabel} htmlFor={aId}>Yanıt</label>
              <textarea
                id={aId}
                className={styles.textarea}
                rows={3}
                maxLength={EVENT_LIMITS.faqAnswerMax}
                value={item.answer}
                onChange={(e) => update({ answer: e.target.value })}
                aria-invalid={Boolean(aErr)}
                aria-describedby={aErr ? `${aId}-err` : undefined}
                disabled={disabled}
              />
              {aErr && <p id={`${aId}-err`} className={styles.fieldError}>{aErr}</p>}
            </div>
          </div>
        );
      }}
    />
  );
}
