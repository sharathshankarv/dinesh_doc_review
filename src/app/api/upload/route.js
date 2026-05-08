import { NextResponse } from 'next/server';
import { writeFile, mkdir, readFile, rm } from 'fs/promises';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { execFile } from 'child_process';
import { promisify } from 'util';
import os from 'os';
import { getUploadsDir } from '@/lib/fileStorage';
import { dataFile, readJson, writeJson } from '@/lib/jsonStore';
import { computeBufferHash, extractAndChunkDocument, PROCESSING_VERSION } from '@/lib/documentProcessing';

const execFileAsync = promisify(execFile);

const UPLOADS_DIR = getUploadsDir();
const DOCUMENTS_FILE = dataFile('documents.json');
const ANNOTATIONS_FILE = dataFile('annotations.json');
const COMMENTS_FILE = dataFile('comments.json');
const INDEX_FILE = dataFile('document_indexes.json');
const MAX_FILE_SIZE = 50 * 1024 * 1024;
const OFFICE_EXTENSIONS = new Set(['.doc', '.docx', '.ppt', '.pptx']);
const ALLOWED_EXTENSIONS = new Set(['.pdf', ...OFFICE_EXTENSIONS]);
const MACOS_SOFFICE_PATH = '/Applications/LibreOffice.app/Contents/MacOS/soffice';

function getFileExtension(filename = '') {
  return path.extname(filename).toLowerCase();
}

function isPdfFile(file) {
  return file.type === 'application/pdf' || getFileExtension(file.name) === '.pdf';
}

function isOfficeFile(file) {
  return OFFICE_EXTENSIONS.has(getFileExtension(file.name));
}

async function convertOfficeBufferToPdf(buffer, originalFilename) {
  const tmpDir = await mkdir(path.join(os.tmpdir(), `doc-convert-${uuidv4()}`), { recursive: true });
  const originalExt = getFileExtension(originalFilename);
  const sourcePath = path.join(tmpDir, `source${originalExt}`);
  const outputPath = path.join(tmpDir, 'source.pdf');
  try {
    await writeFile(sourcePath, buffer);
    const conversionTarget =
      originalExt === '.ppt' || originalExt === '.pptx' ? 'pdf:impress_pdf_Export' : 'pdf';
    const args = ['--headless', '--convert-to', conversionTarget, '--outdir', tmpDir, sourcePath];
    try {
      await execFileAsync('soffice', args);
    } catch (error) {
      if (error?.code === 'ENOENT') await execFileAsync(MACOS_SOFFICE_PATH, args);
      else throw error;
    }
    return await readFile(outputPath);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
}

function buildNativeAnnotationRecords(documentId, extracted) {
  return extracted.map((item) => ({
    id: uuidv4(),
    documentId,
    pageNumber: item.pageNumber || item.slideNumber || 1,
    selectedText: item.selectedText || item.text || '',
    rects: Array.isArray(item.rects) ? item.rects : [],
    color: item.color || 'yellow',
    author: item.author || 'Unknown',
    createdAt: new Date().toISOString(),
    source: 'native',
    sourceType: item.sourceType || 'unknown',
    nativeRef: item.nativeRef || null,
    text: item.text || '',
  }));
}

function buildNativeCommentRecords(documentId, nativeAnnotations) {
  return nativeAnnotations
    .filter((a) => String(a.text || '').trim())
    .map((a) => ({
      id: uuidv4(),
      annotationId: a.id,
      documentId,
      author: a.author || 'Unknown',
      authorColor: '#6366f1',
      text: String(a.text || '').trim(),
      createdAt: new Date().toISOString(),
      source: 'native',
    }));
}

export async function POST(request) {
  try {
    await mkdir(UPLOADS_DIR, { recursive: true });
    const formData = await request.formData();
    const file = formData.get('file');
    if (!file) return NextResponse.json({ error: 'No file uploaded' }, { status: 400 });

    const extension = getFileExtension(file.name);
    if (!ALLOWED_EXTENSIONS.has(extension)) {
      return NextResponse.json(
        { error: 'Only PDF, DOC, DOCX, PPT, and PPTX files are allowed' },
        { status: 400 }
      );
    }
    if (file.size > MAX_FILE_SIZE) {
      return NextResponse.json({ error: 'File too large. Max 50MB.' }, { status: 400 });
    }

    const id = uuidv4();
    const bytes = await file.arrayBuffer();
    const buffer = Buffer.from(bytes);
    const contentHash = computeBufferHash(buffer);
    const docs = await readJson(DOCUMENTS_FILE, []);
    const indexStore = await readJson(INDEX_FILE, {});
    const existingIndex = indexStore[contentHash];
    const canReuseIndex =
      existingIndex &&
      Number(existingIndex.processingVersion || 0) >= PROCESSING_VERSION;

    let extraction = existingIndex;
    if (!canReuseIndex) {
      extraction = await extractAndChunkDocument({ extension, buffer });
      indexStore[contentHash] = extraction;
      await writeJson(INDEX_FILE, indexStore);
      console.log('[upload] Extraction computed', {
        documentId: id,
        extension,
        contentHash,
        stats: extraction.stats || null,
        processingVersion: extraction.processingVersion || null,
      });
    } else {
      console.log('[upload] Reusing cached extraction', {
        documentId: id,
        extension,
        contentHash,
        stats: extraction?.stats || null,
        processingVersion: extraction?.processingVersion || null,
        nativeAnnotationCount: Array.isArray(extraction?.extractedAnnotations)
          ? extraction.extractedAnnotations.length
          : 0,
      });
    }

    const pdfFilename = `${id}.pdf`;
    const pdfFilepath = path.join(UPLOADS_DIR, pdfFilename);
    let outputBuffer = null;
    let originalDocxFilename = null;
    let originalPptxFilename = null;
    let docxUrl = null;
    let pptxUrl = null;

    if (isPdfFile(file)) {
      outputBuffer = buffer;
    } else if (isOfficeFile(file)) {
      if (extension === '.docx') {
        originalDocxFilename = `${id}.docx`;
        await writeFile(path.join(UPLOADS_DIR, originalDocxFilename), buffer);
        docxUrl = `/api/uploads/${originalDocxFilename}`;
      }
      if (extension === '.pptx') {
        originalPptxFilename = `${id}.pptx`;
        await writeFile(path.join(UPLOADS_DIR, originalPptxFilename), buffer);
        pptxUrl = `/api/uploads/${originalPptxFilename}`;
      }
      outputBuffer = await convertOfficeBufferToPdf(buffer, file.name);
    }

    if (outputBuffer) await writeFile(pdfFilepath, outputBuffer);

    const document = {
      id,
      name: file.name,
      filename: pdfFilename,
      size: outputBuffer ? outputBuffer.length : buffer.length,
      url: `/api/uploads/${pdfFilename}`,
      sourceType: extension === '.pdf' ? 'pdf' : 'office',
      originalExtension: extension,
      uploadedAt: new Date().toISOString(),
      contentHash,
      extractionStats: extraction.stats,
      ...(originalDocxFilename ? { originalDocxFilename, docxUrl, viewMode: null } : {}),
      ...(originalPptxFilename ? { originalPptxFilename, pptxUrl, viewMode: 'pptx' } : {}),
    };

    docs.push(document);
    await writeJson(DOCUMENTS_FILE, docs);

    const annotations = await readJson(ANNOTATIONS_FILE, []);
    const nativeAnnotations = buildNativeAnnotationRecords(id, extraction.extractedAnnotations || []);
    if (nativeAnnotations.length > 0) {
      console.log('[upload] Native annotations extracted', {
        documentId: id,
        count: nativeAnnotations.length,
        sample: nativeAnnotations.slice(0, 5).map((a) => ({
          id: a.id,
          pageNumber: a.pageNumber,
          author: a.author,
          sourceType: a.sourceType,
          selectedTextPreview: String(a.selectedText || '').slice(0, 120),
        })),
      });

      await writeJson(ANNOTATIONS_FILE, [...annotations, ...nativeAnnotations]);
      const comments = await readJson(COMMENTS_FILE, []);
      const nativeComments = buildNativeCommentRecords(id, nativeAnnotations);
      if (nativeComments.length > 0) {
        console.log('[upload] Native comments synthesized from document metadata', {
          documentId: id,
          count: nativeComments.length,
          sample: nativeComments.slice(0, 5).map((c) => ({
            id: c.id,
            annotationId: c.annotationId,
            author: c.author,
            textPreview: String(c.text || '').slice(0, 120),
          })),
        });
        await writeJson(COMMENTS_FILE, [...comments, ...nativeComments]);
      }
    }

    return NextResponse.json(document, { status: 201 });
  } catch (error) {
    console.error('Upload error:', error);
    return NextResponse.json({ error: error?.message || 'Upload failed' }, { status: 500 });
  }
}
