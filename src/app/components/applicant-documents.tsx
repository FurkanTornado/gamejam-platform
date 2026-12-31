'use client';

import { useEffect, useRef, useState } from 'react';
import type {
  ApplicationDetailView,
  ApplicationDocumentMetadata,
  DocumentKind,
} from '@/lib/applications/types';
import {
  DOCUMENT_MAX_BYTES_BY_KIND,
  formatFileSize,
  getDocumentKindTitle,
  getDocumentScanMeta,
  type StatusTone,
} from '@/app/components/applicant-labels';
import styles from '@/app/components/applicant.module.css';

type Props = {
  eventSlug: string;
  detail: ApplicationDetailView;
  registrationOpen: boolean;
  onRefresh: () => Promise<void>;
};

const DOCUMENT_CARDS: Array<{
  kind: DocumentKind;
  title: string;
  helper: string;
  inputId: string;
}> = [
  {
    kind: 'transcript',
    title: 'Transkript',
    helper: 'Yalnızca PDF formatında, en fazla 10 MB.',
    inputId: 'doc-upload-transcript',
  },
  {
    kind: 'student_certificate',
    title: 'e-Devlet Öğrenci Belgesi',
    helper: 'Transkriptten ayrı PDF dosyası, en fazla 10 MB.',
    inputId: 'doc-upload-student-certificate',
  },
];

export function ApplicantDocuments({
  eventSlug,
  detail,
  registrationOpen,
  onRefresh,
}: Props) {
  const [uploadingKind, setUploadingKind] = useState<DocumentKind | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteDoc, setConfirmDeleteDoc] = useState<{
    id: string;
    kind: DocumentKind;
    name: string;
  } | null>(null);
  const [cardErrors, setCardErrors] = useState<Partial<Record<DocumentKind, string>>>({});
  const [cardMessages, setCardMessages] = useState<
    Partial<Record<DocumentKind, { text: string; tone: StatusTone }>>
  >({});
  const deleteTriggerRefs = useRef<Partial<Record<DocumentKind, HTMLButtonElement | null>>>({});
  const cancelConfirmRef = useRef<HTMLButtonElement | null>(null);

  // Belge silme ve yükleme kuralı: süre açıkken ve durum draft veya submitted iken
  const statusAllowsChanges =
    detail.application.applicationStatus === 'draft' ||
    detail.application.applicationStatus === 'submitted';
  const canModifyDocuments = registrationOpen && detail.editable && statusAllowsChanges;

  useEffect(() => {
    if (!confirmDeleteDoc) return;
    cancelConfirmRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        const kind = confirmDeleteDoc.kind;
        setConfirmDeleteDoc(null);
        deleteTriggerRefs.current[kind]?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [confirmDeleteDoc]);

  async function handleUpload(
    kind: DocumentKind,
    file: File | null,
    inputElement: HTMLInputElement,
  ) {
    if (!file) return;
    setCardMessages((prev) => ({ ...prev, [kind]: undefined }));

    const maxBytes = DOCUMENT_MAX_BYTES_BY_KIND[kind];
    const maxMb = Math.round(maxBytes / (1024 * 1024));
    const lowerName = file.name.toLowerCase();

    if (!lowerName.endsWith('.pdf')) {
      setCardErrors((prev) => ({
        ...prev,
        [kind]: 'Yalnızca PDF (.pdf) uzantılı dosyalar yüklenebilir.',
      }));
      inputElement.value = '';
      return;
    }

    if (file.size <= 0) {
      setCardErrors((prev) => ({
        ...prev,
        [kind]: 'Boş dosya yüklenemez. Lütfen geçerli bir PDF seçin.',
      }));
      inputElement.value = '';
      return;
    }

    if (file.size > maxBytes) {
      setCardErrors((prev) => ({
        ...prev,
        [kind]: `Dosya boyutu en fazla ${maxMb} MB olabilir (seçilen: ${formatFileSize(file.size)}).`,
      }));
      inputElement.value = '';
      return;
    }

    setCardErrors((prev) => ({ ...prev, [kind]: '' }));
    setUploadingKind(kind);
    try {
      const formData = new FormData();
      formData.set('documentKind', kind);
      formData.set('file', file);
      const response = await fetch(
        `/api/events/${encodeURIComponent(eventSlug)}/applications/me/documents`,
        {
          method: 'POST',
          body: formData,
        },
      );
      const payload = (await response.json()) as {
        document?: ApplicationDocumentMetadata;
        error?: { message?: string };
      };
      if (!response.ok || !payload.document) {
        setCardErrors((prev) => ({
          ...prev,
          [kind]: payload.error?.message ?? 'Belge yüklenemedi. Lütfen tekrar deneyin.',
        }));
        return;
      }

      const scanMeta = getDocumentScanMeta(payload.document.scanStatus);
      setCardMessages((prev) => ({
        ...prev,
        [kind]: {
          text: `${getDocumentKindTitle(kind)} yüklendi. Durum: ${scanMeta.label}.`,
          tone: scanMeta.tone,
        },
      }));
      await onRefresh();
    } catch {
      setCardErrors((prev) => ({
        ...prev,
        [kind]: 'Belge yükleme isteği tamamlanamadı. Bağlantınızı kontrol edip tekrar deneyin.',
      }));
    } finally {
      inputElement.value = '';
      setUploadingKind(null);
    }
  }

  async function handleConfirmDelete(doc: { id: string; kind: DocumentKind; name: string }) {
    setCardErrors((prev) => ({ ...prev, [doc.kind]: '' }));
    setCardMessages((prev) => ({ ...prev, [doc.kind]: undefined }));
    setDeletingId(doc.id);
    try {
      const response = await fetch(
        `/api/events/${encodeURIComponent(eventSlug)}/documents/${encodeURIComponent(doc.id)}`,
        { method: 'DELETE' },
      );
      const payload = (await response.json()) as { error?: { message?: string } };
      if (!response.ok) {
        setCardErrors((prev) => ({
          ...prev,
          [doc.kind]: payload.error?.message ?? 'Belge silinemedi. Lütfen tekrar deneyin.',
        }));
        setConfirmDeleteDoc(null);
        return;
      }
      setConfirmDeleteDoc(null);
      setCardMessages((prev) => ({
        ...prev,
        [doc.kind]: {
          text: `${doc.name} silindi. Gerekirse yeni bir PDF yükleyebilirsiniz.`,
          tone: 'success',
        },
      }));
      await onRefresh();
    } catch {
      setCardErrors((prev) => ({
        ...prev,
        [doc.kind]: 'Belge silme isteği tamamlanamadı. Lütfen tekrar deneyin.',
      }));
      setConfirmDeleteDoc(null);
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <section id="belgeler" className={styles.card} aria-labelledby="belgeler-baslik">
      <div className={styles.cardHeader}>
        <div>
          <h2 id="belgeler-baslik" className={styles.cardTitle}>
            Başvuru Belgeleri
          </h2>
          <p className={styles.cardSubtitle}>
            Transkript ve e-Devlet öğrenci belgesini ayrı PDF dosyaları olarak yükleyin. Her dosya
            en fazla 10 MB olabilir; toplam belge sınırı başvuru başına 20 MB’tır. Belgeleriniz
            yalnızca yetkili incelemesine açıktır ve kontrolden geçtikten sonra indirilebilir.
          </p>
        </div>
      </div>

      {!canModifyDocuments && (
        <div
          className={`${styles.notice} ${styles.notice_neutral}`}
          role="status"
          style={{ marginBottom: 'var(--space-4)' }}
        >
          <p className={styles.noticeText}>
            {!registrationOpen
              ? 'Başvuru süresi kapalı olduğu için belge yükleme ve silme işlemi yapılamaz.'
              : 'Başvurunuz değerlendirme aşamasında olduğu için belgeler artık değiştirilemez veya silinemez.'}
          </p>
        </div>
      )}

      <div className={styles.docGrid}>
        {DOCUMENT_CARDS.map((spec) => {
          const doc = detail.documents.find((item) => item.documentKind === spec.kind) ?? null;
          const scanMeta = doc ? getDocumentScanMeta(doc.scanStatus) : null;
          const isUploading = uploadingKind === spec.kind;
          const isDeleting = Boolean(doc && deletingId === doc.id);
          const isConfirmingThis = Boolean(doc && confirmDeleteDoc?.id === doc.id);
          const error = cardErrors[spec.kind];
          const message = cardMessages[spec.kind];

          return (
            <article key={spec.kind} className={styles.docCard} aria-labelledby={`doc-title-${spec.kind}`}>
              <div className={styles.docHeader}>
                <div>
                  <h3 id={`doc-title-${spec.kind}`} className={styles.docTitle}>
                    {spec.title}
                  </h3>
                  <p className={styles.docMeta}>{spec.helper}</p>
                </div>
                {isUploading ? (
                  <span className={`${styles.badge} ${styles.badge_pending}`}>Yükleniyor…</span>
                ) : scanMeta ? (
                  <span className={`${styles.badge} ${styles[`badge_${scanMeta.tone}`]}`}>
                    {scanMeta.label}
                  </span>
                ) : (
                  <span className={`${styles.badge} ${styles.badge_neutral}`}>Yüklenmedi</span>
                )}
              </div>

              {doc && scanMeta ? (
                <div className={styles.docFileBox}>
                  <p className={styles.docFileName}>{doc.originalFilename}</p>
                  <p className={styles.docFileDetail}>
                    Boyut: {formatFileSize(doc.byteSize)} · {scanMeta.description}
                  </p>
                  <div className={styles.docActions}>
                    {doc.accessible && (
                      <a
                        className={`${styles.btnSecondary} ${styles.btnSmall}`}
                        href={`/api/events/${encodeURIComponent(eventSlug)}/documents/${encodeURIComponent(doc.id)}`}
                      >
                        PDF indir
                      </a>
                    )}
                    {canModifyDocuments && !isConfirmingThis && (
                      <button
                        ref={(el) => {
                          deleteTriggerRefs.current[spec.kind] = el;
                        }}
                        type="button"
                        className={styles.btnDanger}
                        disabled={isUploading || isDeleting}
                        onClick={() =>
                          setConfirmDeleteDoc({
                            id: doc.id,
                            kind: spec.kind,
                            name: doc.originalFilename,
                          })
                        }
                      >
                        Belgeyi sil
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <p className={styles.docEmpty}>Bu alan için henüz bir PDF dosyası yüklenmedi.</p>
              )}

              {isConfirmingThis && doc && (
                <div className={styles.confirmBox} role="region" aria-label={`${spec.title} silme onayı`}>
                  <p className={styles.confirmText}>
                    “{doc.originalFilename}” belgesini silmek istediğinizden emin misiniz?
                    {spec.kind === 'student_certificate' &&
                      ' Öğrenci belgesi silindiğinde öğrencilik doğrulama durumu sıfırlanır.'}
                  </p>
                  <div className={styles.docActions}>
                    <button
                      type="button"
                      className={styles.btnDangerSolid}
                      disabled={isDeleting}
                      onClick={() =>
                        void handleConfirmDelete({
                          id: doc.id,
                          kind: spec.kind,
                          name: doc.originalFilename,
                        })
                      }
                    >
                      {isDeleting ? 'Siliniyor…' : 'Evet, belgeyi sil'}
                    </button>
                    <button
                      ref={cancelConfirmRef}
                      type="button"
                      className={`${styles.btnSecondary} ${styles.btnSmall}`}
                      disabled={isDeleting}
                      onClick={() => {
                        setConfirmDeleteDoc(null);
                        deleteTriggerRefs.current[spec.kind]?.focus();
                      }}
                    >
                      Vazgeç
                    </button>
                  </div>
                </div>
              )}

              {isUploading && (
                <p className={styles.fieldHint} role="status">
                  Belgeniz yükleniyor ve güvenlik kontrolünden geçiriliyor…
                </p>
              )}

              {message && (
                <div
                  className={`${styles.notice} ${styles[`notice_${message.tone}`]}`}
                  role={message.tone === 'danger' ? 'alert' : 'status'}
                >
                  <p className={styles.noticeText}>{message.text}</p>
                </div>
              )}

              {error && (
                <p className={styles.fieldError} role="alert">
                  {error}
                </p>
              )}

              {canModifyDocuments && (
                <div className={styles.fileInputWrap}>
                  <label className={styles.label} htmlFor={spec.inputId}>
                    {doc ? 'Yeni dosya ile değiştir (PDF)' : 'PDF dosyası seçin'}
                  </label>
                  <input
                    id={spec.inputId}
                    className={styles.fileInput}
                    type="file"
                    accept="application/pdf,.pdf"
                    disabled={isUploading || isDeleting}
                    aria-describedby={`doc-hint-${spec.kind}`}
                    onChange={(event) => {
                      const input = event.currentTarget;
                      const file = input.files?.[0] ?? null;
                      void handleUpload(spec.kind, file, input);
                    }}
                  />
                  <p id={`doc-hint-${spec.kind}`} className={styles.fieldHint}>
                    Yalnız PDF (.pdf), en fazla 10 MB. <span className="teacher-only-hint">Gerçek virüs taraması yapılmaz.</span>
                  </p>
                </div>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
