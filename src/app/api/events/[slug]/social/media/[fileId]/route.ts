import { createReadStream } from 'node:fs';
import { getAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { toJsonErrorResponse } from '@/lib/errors/http-error';
import { contentDispositionAttachment } from '@/lib/games/game-service';
import { nodeReadableToWeb } from '@/lib/games/game-zip';
import { getAuthorizedSocialMediaFile } from '@/lib/social/social-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ slug: string; fileId: string }> };

function buildInlineDisposition(originalName: string): string {
  return contentDispositionAttachment(originalName).replace(/^attachment;/, 'inline;');
}

async function handle(request: Request, context: Context, head = false) {
  try {
    const principal = await getAuthenticatedPrincipal(request.headers);
    const { slug, fileId } = await context.params;
    const file = await getAuthorizedSocialMediaFile(principal, slug, fileId);
    const headers: Record<string, string> = {
      'Content-Type': file.mime,
      'Content-Length': String(file.size),
      'Content-Disposition': buildInlineDisposition(file.originalName),
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'private, no-store',
    };
    if (head) {
      return new Response(null, { status: 200, headers });
    }
    const stream = createReadStream(file.diskPath);
    const onAbort = () => {
      if (!stream.destroyed) stream.destroy();
    };
    request.signal.addEventListener('abort', onAbort, { once: true });
    stream.once('close', () => request.signal.removeEventListener('abort', onAbort));
    return new Response(nodeReadableToWeb(stream), { status: 200, headers });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}

export async function GET(request: Request, context: Context) {
  return handle(request, context, false);
}

export async function HEAD(request: Request, context: Context) {
  return handle(request, context, true);
}
