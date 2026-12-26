import { requireAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { AppError } from '@/lib/errors/app-error';
import { toJsonErrorResponse } from '@/lib/errors/http-error';
import {
  createAnnouncement,
  getMemberAnnouncements,
  getOrganizerAnnouncementsDashboard,
  markAllAnnouncementsRead,
} from '@/lib/announcements/announcement-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'no-store' };

type Context = { params: Promise<{ slug: string }> };

export async function GET(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug } = await params;
    const scope = new URL(request.url).searchParams.get('scope');
    if (scope === 'organizer') {
      return Response.json(await getOrganizerAnnouncementsDashboard(principal, slug), { headers });
    }
    return Response.json(await getMemberAnnouncements(principal, slug), { headers });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}

export async function POST(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug } = await params;
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new AppError('VALIDATION_ERROR', 'Geçersiz JSON gövdesi.');
    }
    const payload = body as Record<string, unknown>;
    if (payload.action === 'mark_all_read') {
      return Response.json(await markAllAnnouncementsRead(principal, slug), { headers });
    }
    return Response.json(await createAnnouncement(principal, slug, payload), { status: 201, headers });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
