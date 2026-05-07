import { NextResponse } from 'next/server';
import { dataFile, readJson, writeJson } from '@/lib/jsonStore';

const DOCUMENTS_FILE = dataFile('documents.json');
const ANNOTATIONS_FILE = dataFile('annotations.json');
const INDEX_FILE = dataFile('document_indexes.json');

export async function PATCH(request, context) {
  try {
    const { id } = await context.params;
    const body = await request.json();
    const { viewMode } = body;

    if (viewMode !== 'pdf' && viewMode !== 'docx') {
      return NextResponse.json({ error: 'viewMode must be "pdf" or "docx"' }, { status: 400 });
    }

    const docs = await readJson(DOCUMENTS_FILE, []);
    const idx = docs.findIndex((d) => d.id === id);
    if (idx === -1) {
      return NextResponse.json({ error: 'Document not found' }, { status: 404 });
    }

    const doc = docs[idx];
    if (doc.originalExtension?.toLowerCase() !== '.docx') {
      return NextResponse.json({ error: 'viewMode is only supported for .docx uploads' }, { status: 400 });
    }

    docs[idx] = { ...doc, viewMode };
    await writeJson(DOCUMENTS_FILE, docs);

    return NextResponse.json(docs[idx]);
  } catch (error) {
    console.error('PATCH document error:', error);
    return NextResponse.json({ error: 'Failed to update document' }, { status: 500 });
  }
}

export async function GET(_request, context) {
  try {
    const { id } = await context.params;
    const [docs, annotations, indexStore] = await Promise.all([
      readJson(DOCUMENTS_FILE, []),
      readJson(ANNOTATIONS_FILE, []),
      readJson(INDEX_FILE, {}),
    ]);

    const doc = docs.find((d) => d.id === id);
    if (!doc) return NextResponse.json({ error: 'Document not found' }, { status: 404 });

    const processed = indexStore[doc.contentHash] || { sections: [], chunks: [] };
    const docAnnotations = annotations.filter((a) => a.documentId === id);
    return NextResponse.json({
      metadata: doc,
      sections: processed.sections || [],
      chunks: processed.chunks || [],
      annotations: docAnnotations,
    });
  } catch (error) {
    console.error('GET document error:', error);
    return NextResponse.json({ error: 'Failed to fetch document' }, { status: 500 });
  }
}
