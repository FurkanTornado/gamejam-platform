import { requireAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { toJsonErrorResponse } from '@/lib/errors/http-error';
import { dispatchEventNotificationsAsOrganizer } from '@/lib/announcements/announcement-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'no-store' };

type Context = { params: Promise<{ slug: string }> };

export async function POST(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug } = await params;
    return Response.json(await dispatchEventNotificationsAsOrganizer(principal, slug), { headers });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
