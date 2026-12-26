import { requireAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { AppError } from '@/lib/errors/app-error';
import { toJsonErrorResponse } from '@/lib/errors/http-error';
import {
  bulkRevokeMismatchedAwardCertificates,
  getOrganizerCertificatesOverview,
  issueCertificates,
  revokeCertificate,
  saveCertificateTemplate,
} from '@/lib/certificates/certificate-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ slug: string }> };
const headers = { 'Cache-Control': 'no-store' };

export async function GET(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug } = await params;
    return Response.json(await getOrganizerCertificatesOverview(principal, slug), { headers });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}

export async function PUT(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug } = await params;
    const body = await request.json().catch(() => null);
    return Response.json(await saveCertificateTemplate(principal, slug, body), { headers });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}

export async function POST(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug } = await params;
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') {
      throw new AppError('VALIDATION_ERROR', 'İstek gövdesi geçersiz.');
    }
    if (body.action === 'revoke') {
      return Response.json(await revokeCertificate(principal, slug, body), { headers });
    }
    if (body.action === 'revoke_mismatched_awards') {
      return Response.json(await bulkRevokeMismatchedAwardCertificates(principal, slug, body), { headers });
    }
    if (body.action === 'issue') {
      return Response.json(await issueCertificates(principal, slug, body), { status: 201, headers });
    }
    throw new AppError('VALIDATION_ERROR', 'Geçersiz sertifika işlemi.');
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
