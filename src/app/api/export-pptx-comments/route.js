import { NextResponse } from 'next/server';
import { mkdir, readFile, writeFile, rm } from 'fs/promises';
import path from 'path';
import os from 'os';
import { promisify } from 'util';
import { execFile } from 'child_process';
import { v4 as uuidv4 } from 'uuid';
import { getDataDir, getUploadsDir, getReviewedDir } from '@/lib/fileStorage';

const execFileAsync = promisify(execFile);

const DATA_DIR = getDataDir();
const DOCUMENTS_FILE = path.join(DATA_DIR, 'documents.json');
const ANNOTATIONS_FILE = path.join(DATA_DIR, 'annotations.json');
const COMMENTS_FILE = path.join(DATA_DIR, 'comments.json');
const UPLOADS_DIR = getUploadsDir();
const REVIEWED_DIR = getReviewedDir();
const APPEND_SCRIPT = path.join(process.cwd(), 'scripts', 'append_pptx_review_comments.py');

async function readJsonFile(filePath, fallbackValue) {
  try {
    const data = await readFile(filePath, 'utf-8');
    return JSON.parse(data);
  } catch {
    return fallbackValue;
  }
}

async function appendNativeCommentsWithPython(inputPptxPath, outputPptxPath, threadsJsonPath) {
  await execFileAsync('python3', [APPEND_SCRIPT, inputPptxPath, outputPptxPath, threadsJsonPath]);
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

    if (!document.originalPptxFilename) {
      return NextResponse.json({ error: 'No original PPTX file for this document' }, { status: 400 });
    }

    const sourcePath = path.join(UPLOADS_DIR, document.originalPptxFilename);
    let sourceBuffer;
    try {
      sourceBuffer = await readFile(sourcePath);
    } catch {
      return NextResponse.json({ error: 'Original PPTX file missing on server' }, { status: 404 });
    }

    const pptxAnns = annotations
      .filter((a) => a.documentId === documentId && a.editorKind === 'pptx')
      .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

    const threads = pptxAnns.map((ann) => {
      const threadComments = comments
        .filter((c) => c.annotationId === ann.id)
        .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))
        .map((c) => ({
          author: c.author,
          text: c.text,
          createdAt: c.createdAt,
        }));

      return {
        selectedText: ann.selectedText,
        annotationAuthor: ann.author,
        pageNumber: ann.pageNumber,
        rects: ann.rects || [],
        createdAt: ann.createdAt,
        comments: threadComments,
      };
    });

    const tmpDir = path.join(os.tmpdir(), `pptx-comments-${uuidv4()}`);
    await mkdir(tmpDir, { recursive: true });
    const inputPath = path.join(tmpDir, 'source.pptx');
    const threadsPath = path.join(tmpDir, 'threads.json');
    const outputTmp = path.join(tmpDir, 'out.pptx');

    try {
      await writeFile(inputPath, sourceBuffer);
      await writeFile(threadsPath, JSON.stringify({ threads }, null, 2));

      await appendNativeCommentsWithPython(inputPath, outputTmp, threadsPath);

      const outBuf = await readFile(outputTmp);
      const outputFilename = `${document.id}-review-comments-${Date.now()}.pptx`;
      const outputPath = path.join(REVIEWED_DIR, outputFilename);
      await writeFile(outputPath, outBuf);

      return NextResponse.json({
        success: true,
        reviewedUrl: `/api/reviewed/${outputFilename}`,
        format: 'pptx',
        submittedAt: new Date().toISOString(),
      });
    } catch (err) {
      console.error('export-pptx-comments:', err);
      const stderr = err?.stderr != null ? String(err.stderr) : '';
      const stdout = err?.stdout != null ? String(err.stdout) : '';
      const detail = [stderr, stdout, err?.message || ''].filter(Boolean).join('\n').trim();
      const hint =
        'Requires python3 and python-pptx (pip install python-pptx). ' +
        (detail ? `\n${detail.slice(0, 1200)}` : '');
      return NextResponse.json(
        { error: 'Failed to inject comments into PPTX', message: hint },
        { status: 500 }
      );
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  } catch (error) {
    console.error('Export pptx comments error:', error);
    return NextResponse.json({ error: 'Failed to export PPTX comments' }, { status: 500 });
  }
}
