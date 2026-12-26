import { requireAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { toJsonErrorResponse } from '@/lib/errors/http-error';
import { deleteDraftSocialMedia, uploadSocialMediaFile } from '@/lib/social/social-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'no-store' };

type Context = { params: Promise<{ slug: string }> };

export async function POST(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug } = await params;
    const purposeParam = new URL(request.url).searchParams.get('purpose');
    const purpose = purposeParam === 'sponsor_logo' ? 'sponsor_logo' : 'post_photo';
    const result = await uploadSocialMediaFile(principal, slug, request, purpose);
    return Response.json(result, { status: 201, headers });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}

export async function DELETE(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug } = await params;
    const fileId = new URL(request.url).searchParams.get('fileId') ?? '';
    await deleteDraftSocialMedia(principal, slug, fileId);
    return Response.json({ deleted: true }, { headers });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
