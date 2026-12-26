import { requireAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { AppError } from '@/lib/errors/app-error';
import { toJsonErrorResponse } from '@/lib/errors/http-error';
import {
  cancelUnpublishedAnnouncement,
  markAnnouncementRead,
  updateUnpublishedAnnouncement,
  withdrawPublishedAnnouncement,
} from '@/lib/announcements/announcement-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'no-store' };

type Context = { params: Promise<{ slug: string; id: string }> };

export async function POST(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug, id } = await params;
    return Response.json(await markAnnouncementRead(principal, slug, id), { headers });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}

export async function PATCH(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug, id } = await params;
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new AppError('VALIDATION_ERROR', 'Geçersiz JSON gövdesi.');
    }
    const payload = body as Record<string, unknown>;
    switch (payload.action) {
      case 'update':
        return Response.json(await updateUnpublishedAnnouncement(principal, slug, id, payload), { headers });
      case 'cancel':
        return Response.json(await cancelUnpublishedAnnouncement(principal, slug, id, payload), { headers });
      case 'withdraw':
        return Response.json(await withdrawPublishedAnnouncement(principal, slug, id, payload), { headers });
      default:
        throw new AppError('VALIDATION_ERROR', 'İşlem türü geçersiz.');
    }
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
