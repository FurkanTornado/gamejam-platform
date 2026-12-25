import {
  BAUN_MAILBOX_CHANNELS,
  STUDENT_CERTIFICATE_MAX_BYTES,
  TRANSCRIPT_MAX_BYTES,
  type ApplicationDetailView,
  type BaunMailboxChannel,
  type DocumentKind,
} from '@/lib/applications/types';

export type StatusTone = 'neutral' | 'pending' | 'success' | 'danger' | 'accent';

export type StatusMeta = {
  label: string;
  tone: StatusTone;
};

export const DOCUMENT_MAX_BYTES_BY_KIND: Record<DocumentKind, number> = {
  transcript: TRANSCRIPT_MAX_BYTES,
  student_certificate: STUDENT_CERTIFICATE_MAX_BYTES,
};

const APPLICATION_STATUS_META: Record<string, StatusMeta> = {
  draft: { label: 'Taslak', tone: 'neutral' },
  submitted: { label: 'Gönderildi', tone: 'accent' },
  under_review: { label: 'İncelemede', tone: 'pending' },
  accepted: { label: 'Kabul edildi', tone: 'success' },
  waitlisted: { label: 'Yedek listede', tone: 'pending' },
  rejected: { label: 'Olumsuz sonuçlandı', tone: 'danger' },
  withdrawn: { label: 'Geri çekildi', tone: 'neutral' },
};

const EMAIL_VERIFICATION_META: Record<string, StatusMeta> = {
  unverified: { label: 'Doğrulanmadı', tone: 'pending' },
  pending: { label: 'Onay bekliyor', tone: 'pending' },
  verified: { label: 'Doğrulandı', tone: 'success' },
};

const STUDENT_STATUS_META: Record<string, StatusMeta> = {
  unverified: { label: 'Belge bekleniyor', tone: 'neutral' },
  pending_review: { label: 'İnceleme bekliyor', tone: 'pending' },
  verified: { label: 'Onaylandı', tone: 'success' },
  rejected: { label: 'Reddedildi', tone: 'danger' },
};

const DOCUMENT_SCAN_META: Record<string, StatusMeta & { description: string }> = {
  pending: {
    label: 'Kontrol bekliyor',
    description: 'Belgeniz alındı; güvenlik kontrolü tamamlanana kadar indirme kapalıdır.',
    tone: 'pending',
  },
  clean: {
    label: 'Başarılı',
    description: 'Belge güvenlik kontrolünden geçti ve yetkili incelemeye hazır.',
    tone: 'success',
  },
  rejected: {
    label: 'Reddedildi',
    description: 'Belge güvenlik kontrolünden geçemedi. Lütfen geçerli bir PDF yükleyin.',
    tone: 'danger',
  },
  error: {
    label: 'Hata oluştu',
    description: 'Belge kontrolü sırasında beklenmeyen bir sorun oluştu. Daha sonra yeniden yükleyebilirsiniz.',
    tone: 'danger',
  },
};

const RESULT_META: Record<string, StatusMeta> = {
  draft: { label: 'Henüz açıklanmadı', tone: 'neutral' },
  submitted: { label: 'Henüz açıklanmadı', tone: 'neutral' },
  under_review: { label: 'Değerlendiriliyor', tone: 'pending' },
  accepted: { label: 'Kabul edildi', tone: 'success' },
  waitlisted: { label: 'Yedek listede', tone: 'pending' },
  rejected: { label: 'Olumsuz sonuçlandı', tone: 'danger' },
  withdrawn: { label: 'Geri çekildi', tone: 'neutral' },
};

const NOTIFICATION_TYPE_LABELS: Record<string, string> = {
  email_verification: 'E-posta doğrulama bildirimi',
  application_received: 'Başvuru alındı bildirimi',
  application_updated: 'Başvuru güncellendi bildirimi',
  student_status_reviewed: 'Öğrenci belgesi inceleme bildirimi',
  selection_accepted: 'Kabul bildirimi',
  selection_rejected: 'Değerlendirme sonucu bildirimi',
  selection_waitlisted: 'Yedek liste bildirimi',
  waitlist_invited: 'Yedek listeden davet bildirimi',
};

const NOTIFICATION_STATUS_META: Record<string, StatusMeta> = {
  pending: { label: 'Kayıt oluşturuldu', tone: 'pending' },
  processing: { label: 'İşleniyor', tone: 'pending' },
  sent: { label: 'Uygulama içinde', tone: 'success' },
  retry_scheduled: { label: 'Yeniden denenecek', tone: 'pending' },
  failed: { label: 'İletilemedi', tone: 'danger' },
};

export function getApplicationStatusMeta(status: string): StatusMeta {
  return APPLICATION_STATUS_META[status] ?? { label: 'Durum güncelleniyor', tone: 'neutral' };
}

export function getEmailVerificationMeta(status: string): StatusMeta {
  return EMAIL_VERIFICATION_META[status] ?? { label: 'Durum güncelleniyor', tone: 'neutral' };
}

export function getStudentStatusMeta(
  status: string,
  hasCertificate: boolean,
  certificateScanStatus?: string | null,
): StatusMeta {
  if (status === 'unverified' && hasCertificate) {
    if (certificateScanStatus === 'rejected') {
      return { label: 'Belge reddedildi', tone: 'danger' };
    }
    if (certificateScanStatus === 'error') {
      return { label: 'Kontrol hatası', tone: 'danger' };
    }
    return { label: 'İnceleme bekliyor', tone: 'pending' };
  }
  return STUDENT_STATUS_META[status] ?? { label: 'Durum güncelleniyor', tone: 'neutral' };
}

export function getDocumentScanMeta(status: string): StatusMeta & { description: string } {
  return (
    DOCUMENT_SCAN_META[status] ?? {
      label: 'Durum güncelleniyor',
      description: 'Belge durumu şu anda güncelleniyor.',
      tone: 'neutral',
    }
  );
}

export function getResultMeta(applicationStatus: string): StatusMeta {
  return RESULT_META[applicationStatus] ?? { label: 'Durum güncelleniyor', tone: 'neutral' };
}

export function getNotificationTypeLabel(messageType: string): string {
  return NOTIFICATION_TYPE_LABELS[messageType] ?? 'Başvuru bildirimi';
}

export function getNotificationStatusMeta(status: string): StatusMeta {
  return NOTIFICATION_STATUS_META[status] ?? { label: 'Durum güncelleniyor', tone: 'neutral' };
}

export function getMailboxLabel(channel: string): string {
  if (channel === 'event_notification') return 'Uygulama içi bildirim';
  const entry = BAUN_MAILBOX_CHANNELS[channel as BaunMailboxChannel];
  return entry ? entry.label : 'Üniversite posta kutusu';
}

export function getMailboxNote(channel: string): string {
  if (channel === 'baun_outlook') {
    return 'Bu adres Outlook posta kutusunu kullanır; @baun.edu.tr ile otomatik bağlantı yoktur.';
  }
  if (channel === 'baun_student_mail') {
    return 'Bu adres BAÜN Öğrenci Mail (ogrenci.baun.edu.tr) posta kutusunu kullanır; @ogr.balikesir.edu.tr ile otomatik bağlantı yoktur.';
  }
  return 'Bu sürümde dış e-posta gönderilmez; bildirimler uygulama içinde gösterilir.';
}

export function getDocumentKindTitle(kind: DocumentKind): string {
  return kind === 'transcript' ? 'Transkript' : 'e-Devlet Öğrenci Belgesi';
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  return `${(kb / 1024).toFixed(1).replace('.', ',')} MB`;
}

export function formatTrDate(isoDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  return new Intl.DateTimeFormat('tr-TR', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Europe/Istanbul',
  }).format(new Date(`${isoDate}T00:00:00+03:00`));
}

export function formatTrDateTime(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const day = new Intl.DateTimeFormat('tr-TR', {
    timeZone: 'Europe/Istanbul',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(date);
  const time = new Intl.DateTimeFormat('tr-TR', {
    timeZone: 'Europe/Istanbul',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
    .format(date)
    .replace(':', '.');
  return `${day} ${time} (Türkiye saati)`;
}

export type NextStepInfo = {
  title: string;
  description: string;
  tone: StatusTone;
  actionLabel?: string;
  actionHref?: string;
};

export function getNextStepInfo(
  detail: ApplicationDetailView | null,
  eventSlug: string,
  registrationOpen: boolean,
): NextStepInfo {
  if (!detail) {
    if (!registrationOpen) {
      return {
        title: 'Başvuru dönemi şu anda kapalı',
        description:
          'Bu etkinlik için aktif bir başvurunuz bulunmuyor. Başvuru tarihlerini yukarıdan takip edebilirsiniz.',
        tone: 'neutral',
      };
    }
    return {
      title: 'Başvuru formunu doldurup gönderin',
      description:
        'Formu kaydettikten sonra e-posta doğrulaması ve belge yükleme adımları açılacaktır.',
      tone: 'accent',
      actionLabel: 'Forma git',
      actionHref: '#basvuru-formu',
    };
  }

  const app = detail.application;
  const studentCert = detail.documents.find((doc) => doc.documentKind === 'student_certificate');
  const transcript = detail.documents.find((doc) => doc.documentKind === 'transcript');

  if (app.applicationStatus === 'accepted') {
    return {
      title: 'Katılım durumunuzu kontrol edin',
      description:
        'Başvurunuz kabul edildi. Bekleyen bir davetiniz varsa katılım sayfasından yanıtlayabilir; yanıtladıysanız güncel durumunuzu oradan görebilirsiniz.',
      tone: 'success',
      actionLabel: 'Katılım sayfasına git',
      actionHref: `/events/${encodeURIComponent(eventSlug)}/participation`,
    };
  }

  if (app.applicationStatus === 'withdrawn') {
    return {
      title: 'Başvurunuz geri çekildi',
      description: 'Bu etkinlikteki katılım süreciniz sonlandırıldı.',
      tone: 'neutral',
    };
  }

  if (app.applicationStatus === 'rejected') {
    return {
      title: 'Değerlendirme sonucu açıklandı',
      description:
        app.resultSummary || 'Başvurunuz bu dönem için olumlu sonuçlanmadı.',
      tone: 'danger',
    };
  }

  if (app.applicationStatus === 'waitlisted') {
    return {
      title: 'Yedek listede bekliyorsunuz',
      description:
        'Kontenjan açıldığında davet alabilirsiniz. Katılım sayfanızdan güncel davet durumunu kontrol edebilirsiniz.',
      tone: 'pending',
      actionLabel: 'Katılım durumunu kontrol et',
      actionHref: `/events/${encodeURIComponent(eventSlug)}/participation`,
    };
  }

  if (app.emailVerificationStatus !== 'verified') {
    return {
      title: 'E-posta adresinizi doğrulayın',
      description:
        'Başvurunuz alındı. Şimdi tek kullanımlık doğrulama kodunu girerek üniversite e-posta adresinizin size ait olduğunu onaylayın.',
      tone: 'pending',
      actionLabel: 'Doğrulama adımına git',
      actionHref: '#eposta-dogrulama',
    };
  }

  if (app.studentStatusVerification === 'rejected') {
    if (detail.editable && registrationOpen) {
      return {
        title: 'Yeni e-Devlet öğrenci belgesi yükleyin',
        description:
          app.studentStatusReviewNote ||
          'Önceki öğrenci belgeniz incelemede onaylanmadı. Güncel bir PDF yükleyerek tekrar incelemeye gönderebilirsiniz.',
        tone: 'danger',
        actionLabel: 'Belgelere git',
        actionHref: '#belgeler',
      };
    }
    return {
      title: 'Öğrenci belgesi onaylanmadı',
      description:
        app.studentStatusReviewNote || 'Başvuru süresi kapandığı için yeni belge yüklenemez.',
      tone: 'danger',
    };
  }

  if (!studentCert || !transcript) {
    const missing =
      !studentCert && !transcript
        ? 'Transkript ve e-Devlet öğrenci belgesi'
        : !studentCert
          ? 'e-Devlet öğrenci belgesi'
          : 'Transkript';
    if (detail.editable && registrationOpen) {
      return {
        title: `${missing} yükleyin`,
        description:
          'E-posta adresiniz doğrulandı. İncelemenin tamamlanması için eksik PDF belgenizi yükleyin.',
        tone: 'pending',
        actionLabel: 'Belgelere git',
        actionHref: '#belgeler',
      };
    }
    return {
      title: 'Değerlendirme süreci devam ediyor',
      description: 'Başvuru düzenleme süresi kapandı. Eksik belgeler için organizatörle iletişime geçebilirsiniz.',
      tone: 'pending',
    };
  }

  if (studentCert.scanStatus === 'rejected' || studentCert.scanStatus === 'error') {
    if (detail.editable && registrationOpen) {
      return {
        title: 'Öğrenci belgesini yeniden yükleyin',
        description:
          'Yüklediğiniz öğrenci belgesi kontrolden geçemedi. Lütfen geçerli ve okunaklı bir PDF dosyası yükleyin.',
        tone: 'danger',
        actionLabel: 'Belgelere git',
        actionHref: '#belgeler',
      };
    }
  }

  if (app.studentStatusVerification !== 'verified') {
    return {
      title: 'Belgeleriniz inceleme bekliyor',
      description:
        'Başvurunuz, e-posta doğrulamanız ve belgeleriniz alındı. Organizatör ekibi öğrenci belgenizi kontrol edecektir.',
      tone: 'pending',
    };
  }

  return {
    title: 'Başvurunuz değerlendirmeye hazır',
    description:
      'Tüm doğrulamalar tamamlandı. Değerlendirme sonucu açıklandığında bu sayfadan ve bildirim geçmişinizden görebilirsiniz.',
    tone: 'success',
  };
}

export function getActiveStepIndex(detail: ApplicationDetailView | null): number {
  if (!detail) return 0;
  const { applicationStatus, emailVerificationStatus, studentStatusVerification } = detail.application;
  if (['accepted', 'waitlisted', 'rejected', 'withdrawn'].includes(applicationStatus)) {
    return 3;
  }
  if (emailVerificationStatus !== 'verified') {
    return 1;
  }
  if (studentStatusVerification !== 'verified') {
    return 2;
  }
  return 3;
}
