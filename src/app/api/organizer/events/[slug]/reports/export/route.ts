import { requireAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { toJsonErrorResponse } from '@/lib/errors/http-error';
import { exportEventReportCsv } from '@/lib/reports/reports-service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type Context = { params: Promise<{ slug: string }> };

export async function GET(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug } = await params;
    const url = new URL(request.url);
    const csv = await exportEventReportCsv(principal, slug, url.searchParams, url.searchParams.get('section'));
    const safeSlug = slug.replace(/[^a-z0-9-]/gi, '') || 'etkinlik';
    return new Response(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="yonetim-raporu-' + safeSlug + '-' + url.searchParams.get('section') + '.csv"',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
