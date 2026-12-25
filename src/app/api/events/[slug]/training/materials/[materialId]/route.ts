import { requireAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { toJsonErrorResponse } from '@/lib/errors/http-error';
import { readTrainingPdf } from '@/lib/training/training-service';
export const runtime='nodejs';
export const dynamic='force-dynamic';
type Context={params:Promise<{slug:string;materialId:string}>};
export async function GET(request:Request,{params}:Context){
 try{const principal=await requireAuthenticatedPrincipal(request.headers),{slug,materialId}=await params;const bytes=await readTrainingPdf(principal,slug,materialId);return new Response(new Uint8Array(bytes),{headers:{'Content-Type':'application/pdf','Content-Disposition':'inline','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});}catch(error){return toJsonErrorResponse(error);}
}
