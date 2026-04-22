import { NextResponse } from 'next/server';
import { readFile, writeFile, mkdir } from 'fs/promises';
import path from 'path';
import { getDataDir } from '@/lib/fileStorage';

const DATA_DIR = getDataDir();
const DOCUMENTS_FILE = path.join(DATA_DIR, 'documents.json');

async function getDocuments() {
  try {
    await mkdir(DATA_DIR, { recursive: true });
    const data = await readFile(DOCUMENTS_FILE, 'utf-8');
    return JSON.parse(data);
  } catch {
    return [];
  }
}

async function saveDocuments(docs) {
  await mkdir(DATA_DIR, { recursive: true });
  await writeFile(DOCUMENTS_FILE, JSON.stringify(docs, null, 2));
}

export async function PATCH(request, context) {
  try {
    const { id } = await context.params;
    const body = await request.json();
    const { viewMode } = body;

    if (viewMode !== 'pdf' && viewMode !== 'docx') {
      return NextResponse.json({ error: 'viewMode must be "pdf" or "docx"' }, { status: 400 });
    }

    const docs = await getDocuments();
    const idx = docs.findIndex((d) => d.id === id);
    if (idx === -1) {
      return NextResponse.json({ error: 'Document not found' }, { status: 404 });
    }

    const doc = docs[idx];
    if (doc.originalExtension?.toLowerCase() !== '.docx') {
      return NextResponse.json({ error: 'viewMode is only supported for .docx uploads' }, { status: 400 });
    }

    docs[idx] = { ...doc, viewMode };
    await saveDocuments(docs);

    return NextResponse.json(docs[idx]);
  } catch (error) {
    console.error('PATCH document error:', error);
    return NextResponse.json({ error: 'Failed to update document' }, { status: 500 });
  }
}
