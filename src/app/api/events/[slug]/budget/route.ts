import { requireAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { AppError } from '@/lib/errors/app-error';
import { toJsonErrorResponse } from '@/lib/errors/http-error';
import {
  allocateInventory,
  deleteBudgetItem,
  deleteCateringItem,
  deleteOrganizerTask,
  deleteSponsor,
  getBudgetDashboard,
  returnInventoryAllocation,
  saveBudgetCategory,
  saveBudgetItem,
  saveCateringItem,
  saveInventoryItem,
  saveOrganizerTask,
  saveSponsor,
} from '@/lib/budget/budget-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'no-store' };

type Context = { params: Promise<{ slug: string }> };

export async function GET(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug } = await params;
    return Response.json(await getBudgetDashboard(principal, slug), { headers });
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
    const d = body as Record<string, unknown>;
    const str = (v: unknown) => (typeof v === 'string' ? v : '');

    let result: unknown;
    switch (d.action) {
      case 'save_category':
        result = await saveBudgetCategory(principal, slug, d);
        break;
      case 'save_sponsor':
        result = await saveSponsor(principal, slug, d);
        break;
      case 'delete_sponsor':
        result = await deleteSponsor(principal, slug, str(d.id));
        break;
      case 'save_item':
        result = await saveBudgetItem(principal, slug, d);
        break;
      case 'delete_item':
        result = await deleteBudgetItem(principal, slug, str(d.id));
        break;
      case 'save_inventory':
        result = await saveInventoryItem(principal, slug, d);
        break;
      case 'allocate':
        result = await allocateInventory(principal, slug, d);
        break;
      case 'return_allocation':
        result = await returnInventoryAllocation(principal, slug, str(d.id));
        break;
      case 'save_catering':
        result = await saveCateringItem(principal, slug, d);
        break;
      case 'delete_catering':
        result = await deleteCateringItem(principal, slug, str(d.id));
        break;
      case 'save_task':
        result = await saveOrganizerTask(principal, slug, d);
        break;
      case 'delete_task':
        result = await deleteOrganizerTask(principal, slug, str(d.id));
        break;
      default:
        throw new AppError('VALIDATION_ERROR', 'İşlem türü geçersiz.');
    }
    return Response.json(result, { headers });
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
