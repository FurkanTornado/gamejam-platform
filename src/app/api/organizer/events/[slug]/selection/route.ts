import { requireAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { toJsonErrorResponse } from '@/lib/errors/http-error';
import { AppError } from '@/lib/errors/app-error';
import { getSelection, getSelectionOutbox, updateSelectionSettings, evaluateApplication, decideApplication,
  checkApplicationGithub, retrySelectionOutbox, getSelectionDocuments, inviteNextWaitlisted } from '@/lib/selection/selection-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Context = { params: Promise<{slug:string}> };
const headers = { 'Cache-Control': 'no-store' };
export async function GET(request: Request, {params}: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const {slug} = await params;
    const q = new URL(request.url).searchParams;
    if (q.has('documents')) return Response.json({ documents: await getSelectionDocuments(principal,slug,q.get('documents')!) }, {headers});
    if (q.has('outbox')) {
      const outbox = await getSelectionOutbox(principal,slug);
      return Response.json({ messages: outbox.rows, messagesTruncated: outbox.truncated }, {headers});
    }
    const result = await getSelection(principal,slug,{
      status:q.get('status') ?? undefined,category:q.get('category') ?? undefined,
      classYear:q.get('classYear') ?? undefined,department:q.get('department') ?? undefined,
      verification:q.get('verification') ?? undefined,previousRejection:q.get('previousRejection') ?? undefined,
      sort:q.get('sort') ?? undefined,page:Number(q.get('page')) || 1,size:Number(q.get('size')) || 20,
    });
    return Response.json(result,{headers});
  } catch (error) { return toJsonErrorResponse(error); }
}
export async function POST(request: Request, {params}: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const {slug} = await params;
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') throw new AppError('VALIDATION_ERROR','İstek geçersiz.');
    let result;
    switch (body.action) {
      case 'settings': result = await updateSelectionSettings(principal,slug,body.settings); break;
      case 'evaluate': result = await evaluateApplication(principal,slug,body.id,body); break;
      case 'decide': result = await decideApplication(principal,slug,body.id,body); break;
      case 'invite_next': result = await inviteNextWaitlisted(principal,slug,body.category); break;
      case 'github': result = await checkApplicationGithub(principal,slug,body.id); break;
      case 'retry': result = await retrySelectionOutbox(principal,slug,body.id); break;
      default: throw new AppError('VALIDATION_ERROR','İşlem geçersiz.');
    }
    return Response.json(result,{headers});
  } catch (error) { return toJsonErrorResponse(error); }
}
