import { requireAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { toJsonErrorResponse } from '@/lib/errors/http-error';
import { AppError } from '@/lib/errors/app-error';
import { assertCanUploadTrainingPdf, uploadTrainingPdf } from '@/lib/training/training-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ slug: string }> };

function isFormDataParseError(error: unknown): boolean {
  return (
    error instanceof TypeError &&
    /formdata|multipart|boundary|content-type|parse body/i.test(error.message)
  );
}

export async function POST(request: Request, { params }: Context) {
  try {
    const principal = await requireAuthenticatedPrincipal(request.headers);
    const { slug } = await params;
    await assertCanUploadTrainingPdf(principal, slug);

    const mediaType = request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() ?? '';
    if (mediaType !== 'multipart/form-data') {
      throw new AppError('VALIDATION_ERROR', 'PDF yükleme isteği multipart/form-data biçiminde olmalıdır.');
    }

    let form: FormData;
    try {
      form = await request.formData();
    } catch (error) {
      if (isFormDataParseError(error)) {
        throw new AppError('VALIDATION_ERROR', 'İstek gövdesi geçerli bir form verisi değil.');
      }
      throw error;
    }

    const rawTrainingId = form.get('trainingId');
    const rawTitle = form.get('title');
    const file = form.get('file');
    const trainingId = typeof rawTrainingId === 'string' ? rawTrainingId : '';
    const title = typeof rawTitle === 'string' ? rawTitle : '';
    if (!(file instanceof File)) throw new AppError('VALIDATION_ERROR', 'PDF dosyası seçin.');
    const bytes = Buffer.from(await file.arrayBuffer());
    return Response.json(
      await uploadTrainingPdf(principal, slug, trainingId, title, {
        name: file.name,
        type: file.type,
        bytes,
      }),
      { status: 201, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    return toJsonErrorResponse(error);
  }
}
