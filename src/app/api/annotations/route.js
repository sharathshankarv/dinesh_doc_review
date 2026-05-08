import { NextResponse } from 'next/server';
import { v4 as uuidv4 } from 'uuid';
import { dataFile, readJson, writeJson } from '@/lib/jsonStore';

const ANNOTATIONS_FILE = dataFile('annotations.json');

export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const documentId = searchParams.get('documentId');
    let annotations = await readJson(ANNOTATIONS_FILE, []);
    if (documentId) annotations = annotations.filter((a) => a.documentId === documentId);
    return NextResponse.json(annotations);
  } catch (error) {
    console.error('Error fetching annotations:', error);
    return NextResponse.json({ error: 'Failed to fetch annotations' }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    const body = await request.json();
    const { documentId, selectedText, author, pageNumber, rects, color, editorKind } = body;
    if (!documentId || !selectedText) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    const annotation = {
      id: body.id || uuidv4(),
      documentId,
      pageNumber: pageNumber || 1,
      selectedText,
      rects: Array.isArray(rects) ? rects : [],
      color: color || 'yellow',
      author: author || 'Anonymous',
      source: body.source || 'system',
      sourceType: body.sourceType || (editorKind || null),
      createdAt: new Date().toISOString(),
    };

    const annotations = await readJson(ANNOTATIONS_FILE, []);
    annotations.push(annotation);
    await writeJson(ANNOTATIONS_FILE, annotations);
    return NextResponse.json(annotation, { status: 201 });
  } catch (error) {
    console.error('Error creating annotation:', error);
    return NextResponse.json({ error: 'Failed to create annotation' }, { status: 500 });
  }
}

export async function PATCH(request) {
  try {
    const body = await request.json();
    const { id } = body;
    if (!id) return NextResponse.json({ error: 'Missing annotation id' }, { status: 400 });

    const annotations = await readJson(ANNOTATIONS_FILE, []);
    const index = annotations.findIndex((a) => a.id === id);
    if (index === -1) return NextResponse.json({ error: 'Annotation not found' }, { status: 404 });

    const allowed = ['selectedText', 'rects', 'color', 'author', 'pageNumber', 'text'];
    const patch = {};
    allowed.forEach((key) => {
      if (body[key] !== undefined) patch[key] = body[key];
    });

    annotations[index] = {
      ...annotations[index],
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    console.log('[annotations.patch] Updated annotation', {
      id,
      documentId: annotations[index].documentId,
      pageNumber: annotations[index].pageNumber,
      selectedTextPreview: String(annotations[index].selectedText || '').slice(0, 140),
      textPreview: String(annotations[index].text || '').slice(0, 140),
      source: annotations[index].source,
      sourceType: annotations[index].sourceType,
      nativeRef: annotations[index].nativeRef || null,
    });
    await writeJson(ANNOTATIONS_FILE, annotations);
    return NextResponse.json(annotations[index]);
  } catch (error) {
    console.error('Error updating annotation:', error);
    return NextResponse.json({ error: 'Failed to update annotation' }, { status: 500 });
  }
}

export async function DELETE(request) {
  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    if (!id) return NextResponse.json({ error: 'Missing annotation id' }, { status: 400 });

    const annotations = await readJson(ANNOTATIONS_FILE, []);
    const filtered = annotations.filter((a) => a.id !== id);
    await writeJson(ANNOTATIONS_FILE, filtered);
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error deleting annotation:', error);
    return NextResponse.json({ error: 'Failed to delete annotation' }, { status: 500 });
  }
}
