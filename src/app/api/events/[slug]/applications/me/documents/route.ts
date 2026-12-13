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

    const formData = await request.formData();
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
