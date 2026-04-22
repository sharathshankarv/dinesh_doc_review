import { NextResponse } from 'next/server';
import { writeFile, mkdir, readFile, rm } from 'fs/promises';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { execFile } from 'child_process';
import { promisify } from 'util';
import os from 'os';
import { getDataDir, getUploadsDir } from '@/lib/fileStorage';

const execFileAsync = promisify(execFile);

const DATA_DIR = getDataDir();
const UPLOADS_DIR = getUploadsDir();
const DOCUMENTS_FILE = path.join(DATA_DIR, 'documents.json');
const MAX_FILE_SIZE = 50 * 1024 * 1024;

const OFFICE_EXTENSIONS = new Set(['.doc', '.docx', '.ppt', '.pptx']);
const ALLOWED_EXTENSIONS = new Set(['.pdf', ...OFFICE_EXTENSIONS]);
const MACOS_SOFFICE_PATH = '/Applications/LibreOffice.app/Contents/MacOS/soffice';

async function ensureDirs() {
  await mkdir(DATA_DIR, { recursive: true });
  await mkdir(UPLOADS_DIR, { recursive: true });
}

async function getDocuments() {
  try {
    const data = await readFile(DOCUMENTS_FILE, 'utf-8');
    return JSON.parse(data);
  } catch {
    return [];
  }
}

async function saveDocuments(docs) {
  await writeFile(DOCUMENTS_FILE, JSON.stringify(docs, null, 2));
}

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
  let pdfBuffer = null;

  try {
    await writeFile(sourcePath, buffer);
    const conversionTarget =
      originalExt === '.ppt' || originalExt === '.pptx' ? 'pdf:impress_pdf_Export' : 'pdf';
    const conversionArgs = [
      '--headless',
      '--convert-to',
      conversionTarget,
      '--outdir',
      tmpDir,
      sourcePath,
    ];
    try {
      await execFileAsync('soffice', conversionArgs);
    } catch (error) {
      // On macOS, LibreOffice is often installed as an app bundle and not on PATH.
      if (error?.code === 'ENOENT') {
        await execFileAsync(MACOS_SOFFICE_PATH, conversionArgs);
      } else {
        throw error;
      }
    }

    pdfBuffer = await readFile(outputPath);
  } catch (error) {
    const stderr = error?.stderr || '';
    const missingBinary =
      error?.code === 'ENOENT' || error?.message?.includes(MACOS_SOFFICE_PATH);
    const message = missingBinary
      ? 'LibreOffice is required on the server to convert DOC/PPT files. Install LibreOffice and try again.'
      : `Failed to convert document to PDF. ${stderr}`.trim();

    throw new Error(message);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }

  return pdfBuffer;
}

export async function POST(request) {
  try {
    await ensureDirs();

    const formData = await request.formData();
    const file = formData.get('file');

    if (!file) {
      return NextResponse.json({ error: 'No file uploaded' }, { status: 400 });
    }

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
    const pdfFilename = `${id}.pdf`;
    const pdfFilepath = path.join(UPLOADS_DIR, pdfFilename);

    const bytes = await file.arrayBuffer();
    const buffer = Buffer.from(bytes);
    let originalDocxFilename = null;
    let originalPptxFilename = null;
    let docxUrl = null;
    let pptxUrl = null;
    let outputBuffer;

    if (isPdfFile(file)) {
      outputBuffer = buffer;
    } else if (isOfficeFile(file)) {
      if (extension === '.docx') {
        originalDocxFilename = `${id}.docx`;
        await writeFile(path.join(UPLOADS_DIR, originalDocxFilename), buffer);
        docxUrl = `/api/uploads/${originalDocxFilename}`;
        outputBuffer = await convertOfficeBufferToPdf(buffer, file.name);
      } else if (extension === '.pptx') {
        originalPptxFilename = `${id}.pptx`;
        await writeFile(path.join(UPLOADS_DIR, originalPptxFilename), buffer);
        pptxUrl = `/api/uploads/${originalPptxFilename}`;
        outputBuffer = await convertOfficeBufferToPdf(buffer, file.name);
      } else {
        outputBuffer = await convertOfficeBufferToPdf(buffer, file.name);
      }
    } else {
      outputBuffer = null;
    }

    if (!outputBuffer && !pptxUrl) {
      return NextResponse.json({ error: 'Unsupported file type' }, { status: 400 });
    }

    if (outputBuffer) {
      await writeFile(pdfFilepath, outputBuffer);
    }

    const document = {
      id,
      name: file.name,
      filename: outputBuffer ? pdfFilename : originalPptxFilename,
      size: outputBuffer ? outputBuffer.length : buffer.length,
      url: outputBuffer ? `/api/uploads/${pdfFilename}` : null,
      sourceType: extension === '.pdf' ? 'pdf' : 'office',
      originalExtension: extension,
      uploadedAt: new Date().toISOString(),
      ...(originalDocxFilename
        ? {
            originalDocxFilename,
            docxUrl,
            viewMode: null,
          }
        : {}),
      ...(originalPptxFilename
        ? {
            originalPptxFilename,
            pptxUrl,
            viewMode: 'pptx',
          }
        : {}),
    };

    const docs = await getDocuments();
    docs.push(document);
    await saveDocuments(docs);

    return NextResponse.json(document, { status: 201 });
  } catch (error) {
    console.error('Upload error:', error);
    return NextResponse.json({ error: 'Upload failed' }, { status: 500 });
  }
}
