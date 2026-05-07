import { NextResponse } from 'next/server';
import { dataFile, readJson } from '@/lib/jsonStore';
import { scoreChunksAgainstQuestion, buildGroundedAnswer } from '@/lib/documentProcessing';

const DOCUMENTS_FILE = dataFile('documents.json');
const INDEX_FILE = dataFile('document_indexes.json');

export async function POST(request) {
  try {
    const { documentId, question } = await request.json();
    if (!documentId || !question?.trim()) {
      return NextResponse.json({ error: 'documentId and question are required' }, { status: 400 });
    }

    const docs = await readJson(DOCUMENTS_FILE, []);
    const doc = docs.find((d) => d.id === documentId);
    if (!doc) return NextResponse.json({ error: 'Document not found' }, { status: 404 });

    const indexStore = await readJson(INDEX_FILE, {});
    const processed = indexStore[doc.contentHash];
    if (!processed?.chunks) {
      return NextResponse.json(
        { answer: 'No processed content is available for this document yet.', usedChunks: [] },
        { status: 200 }
      );
    }

    const ranked = scoreChunksAgainstQuestion(processed.chunks, question, 5);
    const response = buildGroundedAnswer(question, ranked);
    return NextResponse.json(response);
  } catch (error) {
    console.error('Query error:', error);
    return NextResponse.json({ error: 'Failed to query document' }, { status: 500 });
  }
}
