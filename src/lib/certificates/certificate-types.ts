export const CERTIFICATE_TYPES = [
  'participant',
  'instructor',
  'assistant',
  'jury',
  'award',
] as const;

export type CertificateType = (typeof CERTIFICATE_TYPES)[number];

export const CERTIFICATE_TYPE_LABELS: Record<CertificateType, string> = {
  participant: 'Katılımcı',
  instructor: 'Eğitmen',
  assistant: 'Yardımcı Eğitmen',
  jury: 'Jüri Üyesi',
  award: 'Ödül',
};

export const CERTIFICATE_STATUS_LABELS: Record<string, string> = {
  valid: 'Geçerli',
  revoked: 'İptal edildi',
  not_found: 'Bulunamadı',
};

export const ALLOWED_TEMPLATE_PLACEHOLDERS = new Set([
  'ad',
  'etkinlik',
  'tur',
  'yil',
  'odul',
  'oyun',
]);

export const CERTIFICATE_NUMBER_RE = /^GJ-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/;

export type CertificateTemplate = {
  title: string;
  bodyTemplate: string;
  signerName: string;
  signerTitle: string;
  accentColor: string;
};

export const DEFAULT_CERTIFICATE_TEMPLATE: CertificateTemplate = {
  title: 'Katılım ve Başarı Belgesi',
  bodyTemplate:
    'Sayın {{ad}}, {{etkinlik}} ({{yil}}) kapsamında {{tur}} olarak sağladığınız katkı ve katılım için teşekkür ederiz.',
  signerName: 'Organizasyon Ekibi',
  signerTitle: 'Etkinlik Koordinatörü',
  accentColor: '#b83817',
};

export function renderCertificateBody(
  template: string,
  values: {
    ad: string;
    etkinlik: string;
    tur: string;
    yil: string | number;
    odul?: string;
    oyun?: string;
  },
): string {
  const map: Record<string, string> = {
    ad: values.ad,
    etkinlik: values.etkinlik,
    tur: values.tur,
    yil: String(values.yil),
    odul: values.odul ?? '',
    oyun: values.oyun ?? '',
  };
  return template.replace(/\{\{\s*([a-z]+)\s*\}\}/g, (_, key: string) => map[key] ?? '');
}
