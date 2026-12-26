import { requireAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { toJsonErrorResponse } from '@/lib/errors/http-error';
import { renderAuthorizedCertificatePdf } from '@/lib/certificates/certificate-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ number: string }> };

export async function GET(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { number } = await params;
    const origin = process.env.BETTER_AUTH_URL || new URL(request.url).origin;
    const { buffer, filename } = await renderAuthorizedCertificatePdf(principal, number, origin);
    return new Response(new Uint8Array(buffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Content-Length': String(buffer.length),
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
