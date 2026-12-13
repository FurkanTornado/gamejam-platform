import { NextResponse } from 'next/server';
import {
  getOwnApplicationForEvent,
  submitOwnApplicationForEvent,
  updateOwnApplicationForEvent,
} from '@/lib/applications/application-service';
import { requireAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { toJsonErrorResponse } from '@/lib/errors/http-error';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type RouteParams = { params: Promise<{ slug: string }> };

export async function GET(request: Request, { params }: RouteParams) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug } = await params;
    const detail = await getOwnApplicationForEvent(principal, slug);
    return NextResponse.json({ detail }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}

export async function POST(request: Request, { params }: RouteParams) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug } = await params;
    const detail = await submitOwnApplicationForEvent(principal, slug, await request.json());
    return NextResponse.json({ detail }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}

export async function PATCH(request: Request, { params }: RouteParams) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug } = await params;
    const detail = await updateOwnApplicationForEvent(principal, slug, await request.json());
    return NextResponse.json({ detail }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
