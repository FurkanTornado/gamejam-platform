import { NextResponse } from 'next/server';
import { uploadOwnApplicationDocument } from '@/lib/applications/document-service';
import { requireAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { AppError } from '@/lib/errors/app-error';
import { toJsonErrorResponse } from '@/lib/errors/http-error';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type RouteParams = { params: Promise<{ slug: string }> };

export async function POST(request: Request, { params }: RouteParams) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug } = await params;

    const mediaType = request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() ?? '';
    if (mediaType !== 'multipart/form-data') {
      throw new AppError('VALIDATION_ERROR', 'Belge yükleme isteği multipart/form-data biçiminde olmalıdır.');
    }
    let formData: FormData;
    try {
      formData = await request.formData();
    } catch (error) {
      if (error instanceof TypeError) {
        throw new AppError('VALIDATION_ERROR', 'İstek gövdesi geçerli bir form verisi değil.');
      }
      throw error;
    }
    const documentKind = formData.get('documentKind');
    const fileEntry = formData.get('file');

    if (typeof documentKind !== 'string') {
      throw new AppError('VALIDATION_ERROR', 'Belge türü (documentKind) zorunludur.');
    }
    if (!(fileEntry instanceof File)) {
      throw new AppError('VALIDATION_ERROR', 'Yüklenecek PDF dosyası (file) zorunludur.');
    }

    const arrayBuffer = await fileEntry.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    const document = await uploadOwnApplicationDocument(principal, slug, {
      documentKind,
      originalFilename: fileEntry.name,
      declaredMimeType: fileEntry.type || 'application/octet-stream',
      buffer,
    });

    return NextResponse.json(
      { document },
      { status: 201, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
