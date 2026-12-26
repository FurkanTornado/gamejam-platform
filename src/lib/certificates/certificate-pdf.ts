import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type PDFKit from 'pdfkit';
import QRCode from 'qrcode';
import {
  CERTIFICATE_TYPE_LABELS,
  renderCertificateBody,
  type CertificateTemplate,
  type CertificateType,
} from './certificate-types';

const PDFDocument = (
  typeof require === 'function'
    ? require('pdfkit')
    : eval('require')('pdfkit')
) as typeof PDFKit;

const FONT_DIR = path.join(process.cwd(), 'src', 'lib', 'certificates', 'fonts');

let cachedFonts: { regular: Buffer; bold: Buffer; serifBold: Buffer } | null = null;

async function loadFonts() {
  if (cachedFonts) return cachedFonts;
  const [regular, bold, serifBold] = await Promise.all([
    readFile(path.join(FONT_DIR, 'DejaVuSans.ttf')),
    readFile(path.join(FONT_DIR, 'DejaVuSans-Bold.ttf')),
    readFile(path.join(FONT_DIR, 'DejaVuSerif-Bold.ttf')),
  ]);
  cachedFonts = { regular, bold, serifBold };
  return cachedFonts;
}

export type CertificatePdfPayload = {
  certificateNumber: string;
  recipientName: string;
  eventName: string;
  eventYear: number;
  certificateType: CertificateType;
  awardLabel: string;
  gameTitle: string;
  issuedAt: string;
  status: 'valid' | 'revoked';
  template: CertificateTemplate;
  verifyUrl: string;
};

function formatDateTr(iso: string): string {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return iso.slice(0, 10);
  return new Intl.DateTimeFormat('tr-TR', {
    timeZone: 'Europe/Istanbul',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(date);
}

export async function generateCertificatePdf(payload: CertificatePdfPayload): Promise<Buffer> {
  const fonts = await loadFonts();
  const qrBuffer = await QRCode.toBuffer(payload.verifyUrl, {
    type: 'png',
    width: 240,
    margin: 1,
    errorCorrectionLevel: 'M',
    color: { dark: '#181614', light: '#fcfaf6' },
  });

  const accent = /^#[0-9a-fA-F]{6}$/.test(payload.template.accentColor)
    ? payload.template.accentColor
    : '#b83817';

  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      layout: 'landscape',
      margin: 0,
      info: {
        Title: `${payload.template.title} - ${payload.recipientName}`,
        Author: payload.eventName,
        Subject: `Doğrulama No: ${payload.certificateNumber}`,
      },
    });

    const chunks: Buffer[] = [];
    doc.on('data', (chunk) => chunks.push(chunk as Buffer));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.registerFont('Sans', fonts.regular);
    doc.registerFont('SansBold', fonts.bold);
    doc.registerFont('SerifBold', fonts.serifBold);

    const W = doc.page.width; // 841.89
    const H = doc.page.height; // 595.28

    // Warm paper background
    doc.rect(0, 0, W, H).fill('#fcfaf6');

    // Top accent bar
    doc.rect(0, 0, W, 12).fill(accent);

    // Subtle double frame
    doc.lineWidth(1.5).strokeColor(accent).rect(28, 32, W - 56, H - 60).stroke();
    doc.lineWidth(0.5).strokeColor('#d6cfc3').rect(36, 40, W - 72, H - 76).stroke();

    // Header brand & event year
    doc.font('SansBold').fontSize(10).fillColor(accent).text('GAME JAM PLATFORM', 64, 62, {
      width: W - 128,
      characterSpacing: 2,
      lineBreak: false,
    });
    doc.font('Sans').fontSize(10).fillColor('#625b53').text(
      `${payload.eventName} · ${payload.eventYear}`,
      64,
      62,
      { width: W - 128, align: 'right', ellipsis: true, lineBreak: false },
    );

    // Main title
    doc.font('SerifBold').fontSize(30).fillColor('#181614').text(
      payload.template.title,
      64,
      96,
      { width: W - 128, align: 'center', lineGap: 4 },
    );

    // Certificate type pill label
    const typeLabel = CERTIFICATE_TYPE_LABELS[payload.certificateType] ?? 'Katılımcı';
    const badgeText =
      payload.certificateType === 'award' && payload.awardLabel
        ? `${typeLabel.toLocaleUpperCase('tr-TR')} · ${payload.awardLabel.toLocaleUpperCase('tr-TR')}`
        : `${typeLabel.toLocaleUpperCase('tr-TR')} BELGESİ`;
    doc.font('SansBold').fontSize(10.5).fillColor(accent).text(badgeText, 64, 152, {
      width: W - 128,
      align: 'center',
      characterSpacing: 1.1,
    });

    // Divider line
    doc.moveTo(W / 2 - 90, 178).lineTo(W / 2 + 90, 178).lineWidth(1).strokeColor('#d6cfc3').stroke();

    // Recipient name (auto-scale down for long Turkish names to avoid overflow!)
    const nameLen = payload.recipientName.length;
    const nameFontSize = nameLen > 48 ? 19 : nameLen > 34 ? 23 : 28;
    doc.font('SerifBold').fontSize(nameFontSize).fillColor('#181614').text(
      payload.recipientName,
      68,
      196,
      { width: W - 136, align: 'center', height: 68, lineGap: 4, ellipsis: true },
    );

    // Rendered body text
    const bodyText = renderCertificateBody(payload.template.bodyTemplate, {
      ad: payload.recipientName,
      etkinlik: payload.eventName,
      tur: typeLabel,
      yil: payload.eventYear,
      odul: payload.awardLabel,
      oyun: payload.gameTitle,
    });
    const extraLine =
      payload.certificateType === 'award' && payload.gameTitle
        ? `\nÖdül: ${payload.awardLabel}${payload.gameTitle ? ` — ${payload.gameTitle}` : ''}`
        : '';

    doc.font('Sans').fontSize(12.5).fillColor('#3f3a34').text(
      `${bodyText}${extraLine}`,
      84,
      276,
      { width: W - 168, align: 'center', height: 118, lineGap: 5, ellipsis: true },
    );

    // Watermark if revoked
    if (payload.status === 'revoked') {
      doc.save();
      doc.translate(W / 2, H / 2);
      doc.rotate(-22);
      doc.font('SansBold').fontSize(68).fillColor('#982323').fillOpacity(0.16);
      doc.text('İPTAL EDİLDİ', -260, -34, { width: 520, align: 'center' });
      doc.restore();
      doc.fillOpacity(1);
    }

    // Bottom footer layout: left = date + number, center = signer, right = QR
    const footerTop = H - 150;
    doc.moveTo(64, footerTop - 16).lineTo(W - 64, footerTop - 16).lineWidth(0.7).strokeColor('#d6cfc3').stroke();

    // Left block: Issue date & certificate number
    doc.font('Sans').fontSize(8.5).fillColor('#625b53').text('Düzenlenme tarihi', 64, footerTop, {
      width: 240,
      lineBreak: false,
    });
    doc.font('SansBold').fontSize(10.5).fillColor('#181614').text(
      formatDateTr(payload.issuedAt),
      64,
      footerTop + 14,
      { width: 240, lineBreak: false },
    );
    doc.font('Sans').fontSize(8.5).fillColor('#625b53').text('Doğrulama numarası', 64, footerTop + 42, {
      width: 260,
      lineBreak: false,
    });
    doc.font('SansBold').fontSize(10).fillColor(accent).text(
      payload.certificateNumber,
      64,
      footerTop + 56,
      { width: 270, lineBreak: false },
    );

    // Center block: Signer
    const signerX = 330;
    doc.moveTo(signerX, footerTop + 46).lineTo(signerX + 210, footerTop + 46).lineWidth(1).strokeColor('#181614').stroke();
    doc.font('SansBold').fontSize(11).fillColor('#181614').text(
      payload.template.signerName,
      signerX - 10,
      footerTop + 52,
      { width: 230, align: 'center', ellipsis: true, lineBreak: false },
    );
    if (payload.template.signerTitle) {
      doc.font('Sans').fontSize(9).fillColor('#625b53').text(
        payload.template.signerTitle,
        signerX - 10,
        footerTop + 68,
        { width: 230, align: 'center', ellipsis: true, lineBreak: false },
      );
    }

    // Right block: QR code & short hint
    const qrSize = 82;
    const qrX = W - 64 - qrSize;
    doc.image(qrBuffer, qrX, footerTop - 6, { width: qrSize, height: qrSize });
    doc.font('Sans').fontSize(7.5).fillColor('#625b53').text(
      'Doğrulamak için okutun',
      qrX - 30,
      footerTop + qrSize - 2,
      { width: qrSize + 60, align: 'center', lineBreak: false },
    );

    doc.end();
  });
}
