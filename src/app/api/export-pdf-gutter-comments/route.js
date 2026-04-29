import { NextResponse } from 'next/server';
import { mkdir, readFile, writeFile } from 'fs/promises';
import path from 'path';
import { getDataDir, getReviewedDir } from '@/lib/fileStorage';

// Reuse the existing "gutter callouts" PDF builder that already renders side comments.
import { buildAnnotatedPdf } from '../submit/route.js';

const DATA_DIR = getDataDir();
const DOCUMENTS_FILE = path.join(DATA_DIR, 'documents.json');
const ANNOTATIONS_FILE = path.join(DATA_DIR, 'annotations.json');
const COMMENTS_FILE = path.join(DATA_DIR, 'comments.json');
const REVIEWED_DIR = getReviewedDir();

async function readJsonFile(filePath, fallbackValue) {
  try {
    const data = await readFile(filePath, 'utf-8');
    return JSON.parse(data);
  } catch {
    return fallbackValue;
  }
}

export async function POST(request) {
  try {
    await mkdir(REVIEWED_DIR, { recursive: true });
    const { documentId } = await request.json();
    if (!documentId) {
      return NextResponse.json({ error: 'documentId is required' }, { status: 400 });
    }

    const [documents, annotations, comments] = await Promise.all([
      readJsonFile(DOCUMENTS_FILE, []),
      readJsonFile(ANNOTATIONS_FILE, []),
      readJsonFile(COMMENTS_FILE, []),
    ]);

    const document = documents.find((d) => d.id === documentId);
    if (!document) {
      return NextResponse.json({ error: 'Document not found' }, { status: 404 });
    }

    const docAnnotations = annotations.filter((a) => a.documentId === documentId);
    const docComments = comments.filter((c) => c.documentId === documentId);

    const annotatedPdfBytes = await buildAnnotatedPdf(document, docAnnotations, docComments);

    const outputFilename = `${document.id}-gutter-comments-${Date.now()}.pdf`;
    const outputPath = path.join(REVIEWED_DIR, outputFilename);
    await writeFile(outputPath, annotatedPdfBytes);

    return NextResponse.json({
      success: true,
      reviewedUrl: `/api/reviewed/${outputFilename}`,
      format: 'pdf',
      submittedAt: new Date().toISOString(),
    });
  } catch (error) {
    console.error('Export pdf gutter comments error:', error);
    return NextResponse.json({ error: 'Failed to export PDF gutter comments' }, { status: 500 });
  }
}

