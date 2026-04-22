import { NextResponse } from 'next/server';
import { readFile, writeFile, mkdir } from 'fs/promises';
import path from 'path';
import { getDataDir } from '@/lib/fileStorage';

const DATA_DIR = getDataDir();
const ANNOTATIONS_FILE = path.join(DATA_DIR, 'annotations.json');

async function ensureDir() {
  await mkdir(DATA_DIR, { recursive: true });
}

async function getAnnotations() {
  try {
    const data = await readFile(ANNOTATIONS_FILE, 'utf-8');
    return JSON.parse(data);
  } catch {
    return [];
  }
}

async function saveAnnotations(annotations) {
  await ensureDir();
  await writeFile(ANNOTATIONS_FILE, JSON.stringify(annotations, null, 2));
}

export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const documentId = searchParams.get('documentId');

    let annotations = await getAnnotations();

    if (documentId) {
      annotations = annotations.filter((a) => a.documentId === documentId);
    }

    return NextResponse.json(annotations);
  } catch (error) {
    console.error('Error fetching annotations:', error);
    return NextResponse.json({ error: 'Failed to fetch annotations' }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    const body = await request.json();
    const { id, documentId, pageNumber, selectedText, rects, color, author, editorKind } = body;

    if (!id || !documentId || !selectedText) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    const normalizedEditorKind = editorKind === 'docx' || editorKind === 'pptx' ? editorKind : null;
    if (!pageNumber || !rects) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    const annotation = {
      id,
      documentId,
      pageNumber,
      selectedText,
      rects,
      color: color || 'yellow',
      author: author || 'Anonymous',
      createdAt: new Date().toISOString(),
      ...(normalizedEditorKind ? { editorKind: normalizedEditorKind } : {}),
    };

    const annotations = await getAnnotations();
    annotations.push(annotation);
    await saveAnnotations(annotations);

    return NextResponse.json(annotation, { status: 201 });
  } catch (error) {
    console.error('Error creating annotation:', error);
    return NextResponse.json({ error: 'Failed to create annotation' }, { status: 500 });
  }
}

export async function DELETE(request) {
  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');

    if (!id) {
      return NextResponse.json({ error: 'Missing annotation id' }, { status: 400 });
    }

    let annotations = await getAnnotations();
    annotations = annotations.filter((a) => a.id !== id);
    await saveAnnotations(annotations);

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error deleting annotation:', error);
    return NextResponse.json({ error: 'Failed to delete annotation' }, { status: 500 });
  }
}
