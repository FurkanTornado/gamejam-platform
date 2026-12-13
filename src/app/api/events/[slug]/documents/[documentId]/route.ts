import { NextResponse } from 'next/server';
import {
  deleteAuthorizedApplicationDocument,
  downloadAuthorizedApplicationDocument,
} from '@/lib/applications/document-service';
import { requireAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { toJsonErrorResponse } from '@/lib/errors/http-error';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type RouteParams = { params: Promise<{ slug: string; documentId: string }> };

export async function GET(request: Request, { params }: RouteParams) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug, documentId } = await params;
    const download = await downloadAuthorizedApplicationDocument(principal, slug, documentId);

    return new NextResponse(new Uint8Array(download.buffer), {
      status: 200,
      headers: {
        'Content-Type': download.contentType,
        'Content-Disposition': `attachment; filename="${download.filename}"`,
        'X-Content-Type-Options': 'nosniff',
        'X-Document-Sha256': download.sha256,
        'Cache-Control': 'no-store, private',
      },
    });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}

export async function DELETE(request: Request, { params }: RouteParams) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug, documentId } = await params;
    const result = await deleteAuthorizedApplicationDocument(principal, slug, documentId);
    return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
