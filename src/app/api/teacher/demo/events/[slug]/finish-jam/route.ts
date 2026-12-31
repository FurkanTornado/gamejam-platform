import { requireAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { finishTeacherDemoJam } from '@/lib/demo/teacher-demo-service';
import { toJsonErrorResponse } from '@/lib/errors/http-error';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
type Context = { params: Promise<{ slug: string }> };

export async function POST(request: Request, context: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug } = await context.params;
    const result = await finishTeacherDemoJam(principal, slug);
    return Response.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
