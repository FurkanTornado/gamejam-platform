import { requireAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { exportSelectionCsv } from '@/lib/selection/selection-service';
import { toJsonErrorResponse } from '@/lib/errors/http-error';
export const dynamic='force-dynamic';
export async function GET(request:Request,{params}:{params:Promise<{slug:string}>}) {
  try {
    const p=await requireAuthenticatedPrincipal(request.headers);
    const csv=await exportSelectionCsv(p,(await params).slug);
    return new Response(csv,{headers:{'Content-Type':'text/csv; charset=utf-8',
      'Content-Disposition':'attachment; filename="selection.csv"','Cache-Control':'no-store'}});
  } catch(e){return toJsonErrorResponse(e);}
}
