import { requireAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { toJsonErrorResponse } from '@/lib/errors/http-error';
import { AppError } from '@/lib/errors/app-error';
import { uploadTrainingPdf } from '@/lib/training/training-service';
export const runtime='nodejs';
export const dynamic='force-dynamic';
type Context={params:Promise<{slug:string}>};
export async function POST(request:Request,{params}:Context){
 try{
  const principal=await requireAuthenticatedPrincipal(request.headers),{slug}=await params,form=await request.formData();
  const rawTrainingId=form.get('trainingId'),rawTitle=form.get('title'),file=form.get('file');
  const trainingId=typeof rawTrainingId==='string'?rawTrainingId:'';
  const title=typeof rawTitle==='string'?rawTitle:'';
  if(!(file instanceof File))throw new AppError('VALIDATION_ERROR','PDF dosyası seçin.');
  const bytes=Buffer.from(await file.arrayBuffer());
  return Response.json(await uploadTrainingPdf(principal,slug,trainingId,title,{name:file.name,type:file.type,bytes}),{status:201,headers:{'Cache-Control':'no-store'}});
 }catch(error){return toJsonErrorResponse(error);}
}
