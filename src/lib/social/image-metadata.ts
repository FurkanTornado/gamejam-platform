import { AppError } from '@/lib/errors/app-error';

export type SupportedImageMime = 'image/png' | 'image/jpeg' | 'image/webp';

export type StrippedImageResult = {
  mime: SupportedImageMime;
  bytes: Buffer;
  width: number | null;
  height: number | null;
  orientation: number;
};

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const SAFE_PNG_CHUNKS = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'sRGB', 'cHRM']);
const SAFE_WEBP_CHUNKS = new Set(['VP8 ', 'VP8L', 'VP8X', 'ALPH', 'ANIM', 'ANMF']);
const MAX_IMAGE_DIMENSION = 12000;

export function detectImageMime(bytes: Buffer): SupportedImageMime | null {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (
    bytes.length >= 12 &&
    bytes.toString('ascii', 0, 4) === 'RIFF' &&
    bytes.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

/**
 * Extracts TIFF IFD0 Orientation tag (0x0112) from a JPEG APP1 Exif payload.
 */
function readJpegExifOrientation(payload: Buffer): number | null {
  if (payload.length < 14) return null;
  if (payload.toString('ascii', 0, 6) !== 'Exif\0\0') return null;
  const tiff = payload.subarray(6);
  if (tiff.length < 8) return null;
  const endian = tiff.toString('ascii', 0, 2);
  const little = endian === 'II' ? true : endian === 'MM' ? false : null;
  if (little === null) return null;
  const u16 = (off: number) => (little ? tiff.readUInt16LE(off) : tiff.readUInt16BE(off));
  const u32 = (off: number) => (little ? tiff.readUInt32LE(off) : tiff.readUInt32BE(off));
  if (u16(2) !== 0x002a) return null;
  const ifdOffset = u32(4);
  if (ifdOffset < 8 || ifdOffset + 2 > tiff.length) return null;
  const entryCount = u16(ifdOffset);
  for (let i = 0; i < entryCount; i += 1) {
    const pos = ifdOffset + 2 + i * 12;
    if (pos + 12 > tiff.length) break;
    const tag = u16(pos);
    if (tag === 0x0112) {
      const type = u16(pos + 2);
      const count = u32(pos + 4);
      if (type === 3 && count === 1) {
        const orientation = u16(pos + 8);
        if (orientation >= 1 && orientation <= 8) return orientation;
      }
      return null;
    }
  }
  return null;
}

/**
 * Builds a minimal, privacy-clean JPEG APP1 segment carrying ONLY the TIFF Orientation tag.
 * Contains zero GPS, Make, Model, DateTime, Software, XMP, IPTC, or thumbnail data.
 */
function buildOrientationOnlyApp1(orientation: number): Buffer {
  // Exif\0\0 (6) + TIFF header (8) + IFD0 count (2) + 1 entry (12) + next IFD (4) = 32 bytes payload
  const payload = Buffer.alloc(32);
  payload.write('Exif\0\0', 0, 6, 'ascii');
  // Big-endian TIFF header
  payload.write('MM', 6, 2, 'ascii');
  payload.writeUInt16BE(0x002a, 8);
  payload.writeUInt32BE(8, 10);
  // IFD0 with 1 entry: Orientation (0x0112), SHORT (3), count 1, value
  payload.writeUInt16BE(1, 14);
  payload.writeUInt16BE(0x0112, 16);
  payload.writeUInt16BE(3, 18);
  payload.writeUInt32BE(1, 20);
  payload.writeUInt16BE(orientation, 24);
  payload.writeUInt16BE(0, 26);
  // Next IFD offset = 0
  payload.writeUInt32BE(0, 28);

  const header = Buffer.alloc(4);
  header[0] = 0xff;
  header[1] = 0xe1;
  header.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([header, payload]);
}

function isSofMarker(marker: number): boolean {
  return (
    marker >= 0xc0 &&
    marker <= 0xcf &&
    marker !== 0xc4 &&
    marker !== 0xc8 &&
    marker !== 0xcc
  );
}

function jpegSegment(marker: number, payload: Buffer): Buffer {
  const header = Buffer.from([0xff, marker, 0, 0]);
  header.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([header, payload]);
}

function stripJpegMetadata(bytes: Buffer): StrippedImageResult {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    throw new AppError('VALIDATION_ERROR', 'JPEG dosyası geçersiz.');
  }
  const kept: Buffer[] = [];
  let orientation = 1;
  let width: number | null = null;
  let height: number | null = null;
  let offset = 2;
  let foundSos = false;

  while (offset < bytes.length) {
    if (bytes[offset] !== 0xff) {
      throw new AppError('VALIDATION_ERROR', 'JPEG yapısı bozuk.');
    }
    while (offset < bytes.length && bytes[offset] === 0xff) offset += 1;
    if (offset >= bytes.length) break;
    const marker = bytes[offset];
    offset += 1;

    if (marker === 0xd9) {
      // EOI
      break;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      kept.push(Buffer.from([0xff, marker]));
      continue;
    }
    if (offset + 2 > bytes.length) {
      throw new AppError('VALIDATION_ERROR', 'JPEG bölümü eksik.');
    }
    const segLen = bytes.readUInt16BE(offset);
    if (segLen < 2 || offset + segLen > bytes.length) {
      throw new AppError('VALIDATION_ERROR', 'JPEG bölüm uzunluğu geçersiz.');
    }
    const segStart = offset - 2;
    const segEnd = offset + segLen;
    const payload = bytes.subarray(offset + 2, segEnd);

    if (marker === 0xda) {
      // Keep the scan header and its entropy-coded data, then go on parsing: progressive
      // images have more segments and scans before the end marker.
      let scanEnd = segEnd;
      while (scanEnd < bytes.length) {
        const next = bytes[scanEnd + 1];
        const isMarker =
          bytes[scanEnd] === 0xff &&
          next !== undefined &&
          next !== 0x00 &&
          next !== 0xff &&
          !(next >= 0xd0 && next <= 0xd7);
        if (isMarker) break;
        scanEnd += 1;
      }
      kept.push(bytes.subarray(segStart, scanEnd));
      foundSos = true;
      offset = scanEnd;
      continue;
    }

    if (marker === 0xe1) {
      // Drop APP1 (GPS, camera, software, datetime, XMP, thumbnails); remember only orientation.
      const detected = foundSos ? null : readJpegExifOrientation(payload);
      if (detected !== null && orientation === 1) {
        orientation = detected;
      }
    } else if (marker === 0xe0) {
      // Keep the JFIF header without its embedded thumbnail; drop JFXX and other APP0 data.
      if (payload.length >= 14 && payload.toString('ascii', 0, 5) === 'JFIF\0') {
        const header = Buffer.from(payload.subarray(0, 14));
        header[12] = 0;
        header[13] = 0;
        kept.push(jpegSegment(marker, header));
      }
    } else if (marker === 0xee) {
      // The fixed-size Adobe block says how colours are encoded; without it they would change.
      if (payload.length >= 12 && payload.toString('ascii', 0, 5) === 'Adobe') {
        kept.push(jpegSegment(marker, payload.subarray(0, 12)));
      }
    } else if ((marker >= 0xc0 && marker <= 0xcf) || (marker >= 0xdb && marker <= 0xdf)) {
      // Only segments needed to decode: frame headers and coding tables.
      if (isSofMarker(marker) && payload.length >= 5) {
        height = payload.readUInt16BE(1);
        width = payload.readUInt16BE(3);
      }
      kept.push(bytes.subarray(segStart, segEnd));
    }

    offset = segEnd;
  }

  if (!foundSos) {
    throw new AppError('VALIDATION_ERROR', 'JPEG görüntü verisi eksik.');
  }

  const parts: Buffer[] = [Buffer.from([0xff, 0xd8])];
  if (orientation >= 2 && orientation <= 8) {
    // Re-emit ONLY orientation tag so image viewers keep upright display without leaking metadata.
    parts.push(buildOrientationOnlyApp1(orientation));
  }
  // Everything after the first image's end marker (e.g. a second picture) is never copied.
  parts.push(...kept, Buffer.from([0xff, 0xd9]));

  const swapped = orientation >= 5 && orientation <= 8;
  return {
    mime: 'image/jpeg',
    bytes: Buffer.concat(parts),
    width: swapped ? height : width,
    height: swapped ? width : height,
    orientation,
  };
}

function stripPngMetadata(bytes: Buffer): StrippedImageResult {
  if (bytes.length < 8 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new AppError('VALIDATION_ERROR', 'PNG dosyası geçersiz.');
  }
  const kept: Buffer[] = [PNG_SIGNATURE];
  let width: number | null = null;
  let height: number | null = null;
  let offset = 8;
  let sawIend = false;

  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString('ascii', offset + 4, offset + 8);
    const total = 12 + length;
    if (offset + total > bytes.length) {
      throw new AppError('VALIDATION_ERROR', 'PNG parçası eksik.');
    }
    if (type === 'IHDR' && length >= 8) {
      width = bytes.readUInt32BE(offset + 8);
      height = bytes.readUInt32BE(offset + 12);
    }
    if (SAFE_PNG_CHUNKS.has(type)) {
      kept.push(bytes.subarray(offset, offset + total));
    }
    offset += total;
    if (type === 'IEND') {
      sawIend = true;
      break;
    }
  }

  if (!sawIend || width === null || height === null) {
    throw new AppError('VALIDATION_ERROR', 'PNG dosyası bozuk veya eksik.');
  }

  return {
    mime: 'image/png',
    bytes: Buffer.concat(kept),
    width,
    height,
    orientation: 1,
  };
}

function parseWebpVp8Dimensions(payload: Buffer): { width: number | null; height: number | null } {
  if (payload.length < 10) return { width: null, height: null };
  // Keyframe start code 0x9D 0x01 0x2A at offset 3
  if (payload[3] === 0x9d && payload[4] === 0x01 && payload[5] === 0x2a) {
    const width = payload.readUInt16LE(6) & 0x3fff;
    const height = payload.readUInt16LE(8) & 0x3fff;
    return { width: width || null, height: height || null };
  }
  return { width: null, height: null };
}

function parseWebpVp8lDimensions(payload: Buffer): { width: number | null; height: number | null } {
  if (payload.length < 5 || payload[0] !== 0x2f) return { width: null, height: null };
  const bits = payload.readUInt32LE(1);
  const width = (bits & 0x3fff) + 1;
  const height = ((bits >>> 14) & 0x3fff) + 1;
  return { width, height };
}

function stripWebpMetadata(bytes: Buffer): StrippedImageResult {
  if (
    bytes.length < 12 ||
    bytes.toString('ascii', 0, 4) !== 'RIFF' ||
    bytes.toString('ascii', 8, 12) !== 'WEBP'
  ) {
    throw new AppError('VALIDATION_ERROR', 'WebP dosyası geçersiz.');
  }

  const keptChunks: Buffer[] = [];
  let width: number | null = null;
  let height: number | null = null;
  let offset = 12;

  // Bytes after the declared RIFF container are not part of the image.
  const riffEnd = Math.min(bytes.length, 8 + bytes.readUInt32LE(4));

  while (offset + 8 <= riffEnd) {
    const fourcc = bytes.toString('ascii', offset, offset + 4);
    const size = bytes.readUInt32LE(offset + 4);
    const padded = size + (size % 2);
    if (offset + 8 + size > riffEnd) {
      throw new AppError('VALIDATION_ERROR', 'WebP parçası eksik.');
    }
    const payloadStart = offset + 8;
    const payload = Buffer.from(bytes.subarray(payloadStart, payloadStart + size));

    if (SAFE_WEBP_CHUNKS.has(fourcc)) {
      if (fourcc === 'VP8X' && payload.length >= 10) {
        // Clear ICC (0x20), EXIF (0x08), XMP (0x04) metadata flags.
        payload[0] &= ~0x2c;
        width = (payload[4] | (payload[5] << 8) | (payload[6] << 16)) + 1;
        height = (payload[7] | (payload[8] << 8) | (payload[9] << 16)) + 1;
      } else if (fourcc === 'VP8 ' && width === null) {
        const dims = parseWebpVp8Dimensions(payload);
        width = dims.width;
        height = dims.height;
      } else if (fourcc === 'VP8L' && width === null) {
        const dims = parseWebpVp8lDimensions(payload);
        width = dims.width;
        height = dims.height;
      }
      const chunkHeader = Buffer.alloc(8);
      chunkHeader.write(fourcc, 0, 4, 'ascii');
      chunkHeader.writeUInt32LE(payload.length, 4);
      keptChunks.push(chunkHeader, payload);
      if (payload.length % 2 === 1) keptChunks.push(Buffer.from([0]));
    }

    offset += 8 + padded;
  }

  if (keptChunks.length === 0) {
    throw new AppError('VALIDATION_ERROR', 'WebP görüntü verisi eksik.');
  }

  const body = Buffer.concat(keptChunks);
  const riffHeader = Buffer.alloc(12);
  riffHeader.write('RIFF', 0, 4, 'ascii');
  riffHeader.writeUInt32LE(body.length + 4, 4);
  riffHeader.write('WEBP', 8, 4, 'ascii');

  return {
    mime: 'image/webp',
    bytes: Buffer.concat([riffHeader, body]),
    width,
    height,
    orientation: 1,
  };
}

export function validateAndStripImageMetadata(bytes: Buffer): StrippedImageResult {
  const mime = detectImageMime(bytes);
  if (!mime) {
    throw new AppError('VALIDATION_ERROR', 'Yalnız PNG, JPEG veya WebP görseli kabul edilir.');
  }
  const result =
    mime === 'image/jpeg'
      ? stripJpegMetadata(bytes)
      : mime === 'image/png'
        ? stripPngMetadata(bytes)
        : stripWebpMetadata(bytes);
  for (const side of [result.width, result.height]) {
    if (side === null || side < 1 || side > MAX_IMAGE_DIMENSION) {
      throw new AppError(
        'VALIDATION_ERROR',
        `Görselin genişliği ve yüksekliği 1 ile ${MAX_IMAGE_DIMENSION} piksel arasında olmalıdır.`,
      );
    }
  }
  return result;
}
