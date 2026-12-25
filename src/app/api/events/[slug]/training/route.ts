import { requireAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { toJsonErrorResponse } from '@/lib/errors/http-error';
import { AppError } from '@/lib/errors/app-error';
import {
  addTrainingMaterial, answerTrainingQuestion, cancelTraining, createTraining, createTrainingQuestion,
  getAttendanceHistory, getAttendanceSummary, getTrainingDashboard, issueAttendanceQr, listTrainingAttendance,
  listTrainingMaterials, listTrainingQuestions, recordManualAttendance, saveTrainingReview,
  setAttendanceThreshold, submitAttendanceQr, updateTraining,
} from '@/lib/training/training-service';

export const runtime='nodejs';
export const dynamic='force-dynamic';
type Context={params:Promise<{slug:string}>};
const headers={'Cache-Control':'no-store'};

export async function GET(request:Request,{params}:Context){
  try{
    const principal=await requireAuthenticatedPrincipal(request.headers),{slug}=await params;
    const query=new URL(request.url).searchParams;
    if(query.has('attendance'))return Response.json({participants:await listTrainingAttendance(principal,slug,query.get('attendance')!)},{headers});
    if(query.has('attendanceHistory'))return Response.json({history:await getAttendanceHistory(principal,slug,query.get('trainingId')??'',query.get('userId')??'')},{headers});
    if(query.has('materials'))return Response.json({materials:await listTrainingMaterials(principal,slug,query.get('materials')!)},{headers});
    if(query.has('questions'))return Response.json({questions:await listTrainingQuestions(principal,slug,query.get('questions')!)},{headers});
    if(query.has('summary'))return Response.json({summary:await getAttendanceSummary(principal,slug)},{headers});
    return Response.json(await getTrainingDashboard(principal,slug),{headers});
  }catch(error){return toJsonErrorResponse(error);}
}

export async function POST(request:Request,{params}:Context){
  try{
    const principal=await requireAuthenticatedPrincipal(request.headers),{slug}=await params;
    const body=await request.json().catch(()=>null);
    if(!body||typeof body!=='object')throw new AppError('VALIDATION_ERROR','İstek geçersiz.');
    const data=body as Record<string,unknown>,action=data.action;
    const str = (value: unknown) => (typeof value === 'string' ? value : '');
    let result:unknown;
    switch(action){
      case 'create': result=await createTraining(principal,slug,data);break;
      case 'update': result=await updateTraining(principal,slug,str(data.trainingId),data);break;
      case 'cancel': result=await cancelTraining(principal,slug,str(data.trainingId));break;
      case 'threshold': result=await setAttendanceThreshold(principal,slug,data.threshold);break;
      case 'attendance': result=await recordManualAttendance(principal,slug,str(data.trainingId),data);break;
      case 'qr_issue': result=await issueAttendanceQr(principal,slug,str(data.trainingId),data.ttlSeconds);break;
      case 'qr_submit': result=await submitAttendanceQr(principal,slug,str(data.trainingId),data.code);break;
      case 'material': result=await addTrainingMaterial(principal,slug,str(data.trainingId),data);break;
      case 'question': result=await createTrainingQuestion(principal,slug,str(data.trainingId),data.question);break;
      case 'answer': result=await answerTrainingQuestion(principal,slug,str(data.questionId),data.answer);break;
      case 'review': result=await saveTrainingReview(principal,slug,str(data.trainingId),data.rating,data.comment);break;
      default: throw new AppError('VALIDATION_ERROR','İşlem geçersiz.');
    }
    return Response.json(result,{status:action==='create'?201:200,headers});
  }catch(error){return toJsonErrorResponse(error);}
}
