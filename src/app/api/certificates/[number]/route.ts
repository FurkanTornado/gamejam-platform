import { toJsonErrorResponse } from '@/lib/errors/http-error';
import { verifyCertificatePublic } from '@/lib/certificates/certificate-service';
import { RateLimitedError } from '@/lib/voting/rate-limit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ number: string }> };
const headers = { 'Cache-Control': 'no-store' };

export async function GET(request: Request, { params }: Context) {
  try {
    const { number } = await params;
    const result = await verifyCertificatePublic(number, request.headers);
    if (result.status === 'not_found') {
      return Response.json(result, { status: 404, headers });
    }
    return Response.json(result, { headers });
  } catch (error) {
    if (error instanceof RateLimitedError) {
      return Response.json(
        { error: { code: 'RATE_LIMITED', message: error.message } },
        { status: 429, headers },
      );
    }
    return toJsonErrorResponse(error);
  }
}
