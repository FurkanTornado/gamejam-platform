import { getBetterAuthNextHandler } from '@/lib/auth/better-auth';
import { rejectUntrustedOrigin } from '@/lib/auth/session-service';
import { toJsonErrorResponse } from '@/lib/errors/http-error';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    return await getBetterAuthNextHandler().GET(request);
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    rejectUntrustedOrigin(request.headers);
    return await getBetterAuthNextHandler().POST(request);
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
