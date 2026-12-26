import { requireAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { toJsonErrorResponse } from '@/lib/errors/http-error';
import { exportComparisonCsv } from '@/lib/reports/reports-service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: Request) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const csv = await exportComparisonCsv(principal, new URL(request.url).searchParams);
    return new Response(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="yillar-arasi-karsilastirma.csv"',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
