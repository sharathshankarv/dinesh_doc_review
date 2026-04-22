import { NextResponse } from 'next/server';
import path from 'path';
import { readFile, stat } from 'fs/promises';
import { getUploadsDir } from '@/lib/fileStorage';

const SAFE_NAME = /^[a-zA-Z0-9._-]+$/;

const MIME = {
  '.pdf': 'application/pdf',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

function contentType(filename) {
  const ext = path.extname(filename).toLowerCase();
  return MIME[ext] || 'application/octet-stream';
}

export async function GET(_request, context) {
  const { filename } = await context.params;
  if (!filename || !SAFE_NAME.test(filename) || filename.includes('..')) {
    return NextResponse.json({ error: 'Invalid filename' }, { status: 400 });
  }

  const dir = getUploadsDir();
  const filePath = path.join(dir, path.basename(filename));

  if (!filePath.startsWith(dir)) {
    return NextResponse.json({ error: 'Invalid path' }, { status: 400 });
  }

  try {
    await stat(filePath);
  } catch {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  const body = await readFile(filePath);
  return new NextResponse(body, {
    status: 200,
    headers: {
      'Content-Type': contentType(filename),
      'Cache-Control': 'private, max-age=3600',
    },
  });
}
