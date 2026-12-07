import { handleUpload, type HandleUploadBody } from '@vercel/blob/client';
import { put } from '@vercel/blob';
import { NextResponse } from 'next/server';

export async function POST(request: Request): Promise<NextResponse> {
  const contentType = request.headers.get('content-type') || '';

  // Direct multipart FormData fallback (used by dashboard/settings and mobile WebView fallback)
  if (contentType.includes('multipart/form-data')) {
    try {
      const formData = await request.formData();
      const file = formData.get('file') as File | null;
      if (!file) {
        return NextResponse.json({ error: 'No file provided' }, { status: 400 });
      }
      const safeName = `${Date.now()}_${file.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
      const blob = await put(safeName, file, {
        access: 'public',
      });
      return NextResponse.json({ url: blob.url, blobUrl: blob.url, downloadUrl: blob.downloadUrl });
    } catch (error) {
      console.error('Vercel Blob Direct Upload Error:', error);
      return NextResponse.json({ error: (error as Error).message }, { status: 400 });
    }
  }

  const body = (await request.json()) as HandleUploadBody;

  try {
    const jsonResponse = await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async () => {
        return {
          allowedContentTypes: [
            'image/jpeg',
            'image/jpg',
            'image/png',
            'image/gif',
            'image/webp',
            'image/heic',
            'image/heif',
            'application/pdf',
            'application/octet-stream',
          ],
          maximumSizeInBytes: 15 * 1024 * 1024, // 15MB
          tokenPayload: JSON.stringify({}),
        };
      },
      onUploadCompleted: async ({ blob }) => {
        console.log('Upload completed', blob.url);
      },
    });
    return NextResponse.json(jsonResponse);
  } catch (error) {
    console.error('Vercel Blob Upload Error:', error);
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
}
