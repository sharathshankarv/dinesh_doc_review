import { NextResponse } from 'next/server';
import { mkdir, readFile, writeFile, rm, readdir } from 'fs/promises';
import path from 'path';
import os from 'os';
import { promisify } from 'util';
import { execFile } from 'child_process';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { v4 as uuidv4 } from 'uuid';
import { getDataDir, getUploadsDir, getReviewedDir } from '@/lib/fileStorage';

const execFileAsync = promisify(execFile);

const DATA_DIR = getDataDir();
const DOCUMENTS_FILE = path.join(DATA_DIR, 'documents.json');
const ANNOTATIONS_FILE = path.join(DATA_DIR, 'annotations.json');
const COMMENTS_FILE = path.join(DATA_DIR, 'comments.json');
const UPLOADS_DIR = getUploadsDir();
const REVIEWED_DIR = getReviewedDir();
const MACOS_SOFFICE_PATH = '/Applications/LibreOffice.app/Contents/MacOS/soffice';

const COLOR_MAP = {
  yellow: rgb(1, 0.93, 0.2),
  blue: rgb(0.55, 0.75, 1),
  green: rgb(0.67, 0.94, 0.73),
  pink: rgb(1, 0.72, 0.83),
  purple: rgb(0.8, 0.7, 0.98),
  orange: rgb(1, 0.82, 0.55),
};
const COMMENT_GUTTER_WIDTH = 230;

async function readJsonFile(filePath, fallbackValue) {
  try {
    const data = await readFile(filePath, 'utf-8');
    return JSON.parse(data);
  } catch {
    return fallbackValue;
  }
}

async function saveDocuments(docs) {
  await writeFile(DOCUMENTS_FILE, JSON.stringify(docs, null, 2));
}

function getOriginalExtension(document) {
  if (document.originalExtension) return document.originalExtension.toLowerCase();
  return path.extname(document.name || '').toLowerCase();
}

async function runSofficeConversion(args) {
  try {
    await execFileAsync('soffice', args);
  } catch (error) {
    if (error?.code === 'ENOENT') {
      await execFileAsync(MACOS_SOFFICE_PATH, args);
    } else {
      throw error;
    }
  }
}

async function convertBetweenFormats(inputPath, outputDir, targetFormat) {
  await runSofficeConversion([
    '--headless',
    '--convert-to',
    targetFormat,
    '--outdir',
    outputDir,
    inputPath,
  ]);

  const files = await readdir(outputDir);
  const wantedExt = `.${targetFormat.toLowerCase()}`;
  const candidates = files.filter((name) => path.extname(name).toLowerCase() === wantedExt);
  if (candidates.length === 0) return null;
  return path.join(outputDir, candidates.sort().at(-1));
}

async function convertPdfToDocxWithPython(inputPdfPath, outputDocxPath) {
  const script = [
    'from pdf2docx import Converter',
    'import sys',
    'pdf_path = sys.argv[1]',
    'docx_path = sys.argv[2]',
    'cv = Converter(pdf_path)',
    'cv.convert(docx_path)',
    'cv.close()',
  ].join('\n');
  await execFileAsync('python3', ['-c', script, inputPdfPath, outputDocxPath]);
}

async function convertPdfToPptxWithPython(inputPdfPath, outputPptxPath) {
  const script = [
    'import os, tempfile, fitz',
    'from pptx import Presentation',
    'from pptx.util import Inches',
    'pdf_path = __import__("sys").argv[1]',
    'pptx_path = __import__("sys").argv[2]',
    'doc = fitz.open(pdf_path)',
    'prs = Presentation()',
    'prs.slide_width = Inches(13.333)',
    'prs.slide_height = Inches(7.5)',
    'blank = prs.slide_layouts[6]',
    'with tempfile.TemporaryDirectory() as td:',
    '  for i, page in enumerate(doc):',
    '    pix = page.get_pixmap(dpi=160)',
    '    img_path = os.path.join(td, f"page_{i}.png")',
    '    pix.save(img_path)',
    '    slide = prs.slides.add_slide(blank)',
    '    slide.shapes.add_picture(img_path, 0, 0, prs.slide_width, prs.slide_height)',
    'prs.save(pptx_path)',
  ].join('\n');
  await execFileAsync('python3', ['-c', script, inputPdfPath, outputPptxPath]);
}

async function convertPdfToOriginalFormat(pdfBuffer, originalExt, targetBaseName) {
  const tmpDir = await mkdir(path.join(os.tmpdir(), `review-export-${uuidv4()}`), {
    recursive: true,
  });
  const pdfInputPath = path.join(tmpDir, `${targetBaseName}.pdf`);
  const expectedConvertedFilename = `${targetBaseName}${originalExt}`;
  const expectedConvertedPath = path.join(tmpDir, expectedConvertedFilename);

  try {
    await writeFile(pdfInputPath, pdfBuffer);
    const directFormat = originalExt.slice(1);
    let convertedPath = await convertBetweenFormats(pdfInputPath, tmpDir, directFormat);

    // Extra free fallback for DOCX: python pdf2docx tends to work better for PDF->DOCX.
    if (!convertedPath && (originalExt === '.docx' || originalExt === '.doc')) {
      const pythonDocxPath = path.join(tmpDir, `${targetBaseName}.docx`);
      try {
        await convertPdfToDocxWithPython(pdfInputPath, pythonDocxPath);
        convertedPath = pythonDocxPath;
        if (originalExt === '.doc') {
          const convertedDocPath = await convertBetweenFormats(pythonDocxPath, tmpDir, 'doc');
          if (convertedDocPath) {
            convertedPath = convertedDocPath;
          }
        }
      } catch {
        // Keep trying other free fallback paths below.
      }
    }

    // Multi-step free fallback for better success rate.
    if (!convertedPath && (originalExt === '.doc' || originalExt === '.docx')) {
      const odtPath = await convertBetweenFormats(pdfInputPath, tmpDir, 'odt');
      if (odtPath) {
        convertedPath = await convertBetweenFormats(odtPath, tmpDir, directFormat);
      }
    }
    if (!convertedPath && (originalExt === '.ppt' || originalExt === '.pptx')) {
      const pythonPptxPath = path.join(tmpDir, `${targetBaseName}.pptx`);
      try {
        await convertPdfToPptxWithPython(pdfInputPath, pythonPptxPath);
        convertedPath = pythonPptxPath;
        if (originalExt === '.ppt') {
          const convertedPptPath = await convertBetweenFormats(pythonPptxPath, tmpDir, 'ppt');
          if (convertedPptPath) {
            convertedPath = convertedPptPath;
          }
        }
      } catch {
        // Continue with LibreOffice ODP path fallback.
      }
    }

    if (!convertedPath && (originalExt === '.ppt' || originalExt === '.pptx')) {
      const odpPath = await convertBetweenFormats(pdfInputPath, tmpDir, 'odp');
      if (odpPath) {
        convertedPath = await convertBetweenFormats(odpPath, tmpDir, directFormat);
      }
    }

    if (!convertedPath) {
      try {
        const convertedBuffer = await readFile(expectedConvertedPath);
        return { buffer: convertedBuffer, filename: expectedConvertedFilename };
      } catch {
        throw new Error(`Conversion succeeded but no ${originalExt} output file was produced.`);
      }
    }

    const convertedBuffer = await readFile(convertedPath);
    return {
      buffer: convertedBuffer,
      filename: path.basename(convertedPath) || expectedConvertedFilename,
      format: originalExt.slice(1),
    };
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
}

function isMissingLibreOfficeError(error) {
  return (
    error?.code === 'ENOENT' &&
    (error?.syscall?.includes('spawn soffice') || error?.path === MACOS_SOFFICE_PATH)
  );
}

function formatCommentTimestamp(value) {
  try {
    return new Date(value).toLocaleString('en-US');
  } catch {
    return value || '';
  }
}

function wrapLine(text, maxChars = 95) {
  if (!text) return [''];
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let current = '';
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (next.length > maxChars) {
      if (current) lines.push(current);
      current = word;
    } else {
      current = next;
    }
  }
  if (current) lines.push(current);
  return lines.length ? lines : [''];
}

function buildInlineCommentText(thread) {
  if (!thread || thread.length === 0) return '';
  const sorted = [...thread].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
  // Show the full conversation (including replies) inside the PDF gutter callout.
  // Each entry is rendered as "Author: message" and later wrapped into multiple lines.
  return sorted
    .map((c) => `${(c.author || 'Unknown').trim()}: ${String(c.text || '').trim() || '(empty)'}`)
    .join('\n');
}

function clampColor(value) {
  return Math.max(0, Math.min(1, value));
}

function mixColor(base, target, weight) {
  return [
    clampColor(base[0] * (1 - weight) + target[0] * weight),
    clampColor(base[1] * (1 - weight) + target[1] * weight),
    clampColor(base[2] * (1 - weight) + target[2] * weight),
  ];
}

function colorFromArray(c) {
  return rgb(c[0], c[1], c[2]);
}

function getBaseColorArray(colorName) {
  const c = COLOR_MAP[colorName] || COLOR_MAP.yellow;
  return [c.red, c.green, c.blue];
}

function intersectsBox(a, b) {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

function placeCalloutBox(pageWidth, pageHeight, preferredY, boxWidth, boxHeight, placedBoxes) {
  const x = Math.max(8, pageWidth - boxWidth - 10);
  const minY = 8;
  const maxY = Math.max(minY, pageHeight - boxHeight - 8);
  const startY = Math.min(maxY, Math.max(minY, preferredY));

  const hasCollision = (y) =>
    placedBoxes.some((b) => intersectsBox({ x, y, width: boxWidth, height: boxHeight }, b));

  // Prefer whitespace above the selected line first.
  if (!hasCollision(startY)) return { x, y: startY };

  const step = Math.max(12, Math.floor(boxHeight * 0.22));
  for (let delta = step; delta <= pageHeight; delta += step) {
    const upY = startY - delta;
    if (upY >= minY && !hasCollision(upY)) return { x, y: upY };

    // Fallback: try below only when above is unavailable.
    const downY = startY + delta;
    if (downY <= maxY && !hasCollision(downY)) return { x, y: downY };
  }

  return { x, y: startY };
}

async function appendReviewSummaryPages(pdfDoc, annotations, comments) {
  const titleFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const bodyFont = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const pageSize = { width: 612, height: 792 };
  const margin = 44;
  const lineHeight = 14;
  let page = pdfDoc.addPage([pageSize.width, pageSize.height]);
  let y = pageSize.height - margin;

  const newPage = () => {
    page = pdfDoc.addPage([pageSize.width, pageSize.height]);
    y = pageSize.height - margin;
  };

  const writeLine = (text, options = {}) => {
    const { font = bodyFont, size = 10, color = rgb(0.1, 0.1, 0.1), spacing = lineHeight } = options;
    if (y < margin + spacing) newPage();
    page.drawText(text, { x: margin, y, font, size, color });
    y -= spacing;
  };

  writeLine('Review Summary', { font: titleFont, size: 18, spacing: 22 });
  writeLine(`Generated: ${new Date().toLocaleString('en-US')}`, { size: 10, color: rgb(0.3, 0.3, 0.3) });
  y -= 6;

  const commentsByAnnotation = comments.reduce((acc, comment) => {
    const key = comment.annotationId;
    if (!acc[key]) acc[key] = [];
    acc[key].push(comment);
    return acc;
  }, {});

  for (const annotation of annotations) {
    const thread = commentsByAnnotation[annotation.id] || [];
    const excerpt = (annotation.selectedText || '').replace(/\s+/g, ' ').trim();
    writeLine(`Page ${annotation.pageNumber} | ${annotation.author || 'Unknown'}`, {
      font: titleFont,
      size: 11,
      color: rgb(0.15, 0.15, 0.15),
      spacing: 16,
    });

    for (const line of wrapLine(`Selected: "${excerpt || '[No text]'}"`)) {
      writeLine(line, { size: 10 });
    }

    if (thread.length === 0) {
      writeLine('Comments: none', { size: 10, color: rgb(0.35, 0.35, 0.35) });
      y -= 4;
      continue;
    }

    writeLine(`Comments (${thread.length}):`, { size: 10, font: titleFont, spacing: 14 });
    for (const comment of thread) {
      const header = `- ${comment.author || 'Unknown'} @ ${formatCommentTimestamp(comment.createdAt)}`;
      writeLine(header, { size: 9, color: rgb(0.25, 0.25, 0.25), spacing: 12 });
      for (const line of wrapLine(comment.text || '', 88)) {
        writeLine(`  ${line}`, { size: 10 });
      }
      y -= 2;
    }
    y -= 6;
  }
}

export async function buildAnnotatedPdf(document, annotations, comments) {
  const sourcePdfPath = path.join(UPLOADS_DIR, document.filename);
  const sourcePdfBytes = await readFile(sourcePdfPath);
  const sourcePdfDoc = await PDFDocument.load(sourcePdfBytes);
  const pdfDoc = await PDFDocument.create();
  const sourcePages = sourcePdfDoc.getPages();
  const pages = [];
  const bodyFont = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const titleFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const contentSizeByPage = {};
  const commentsByAnnotation = comments.reduce((acc, comment) => {
    if (!acc[comment.annotationId]) acc[comment.annotationId] = [];
    acc[comment.annotationId].push(comment);
    return acc;
  }, {});
  const placedCalloutsByPage = {};
  const overflowEntries = [];

  // Keep source PDF page content untouched by drawing it on a new wider page.
  for (let index = 0; index < sourcePages.length; index += 1) {
    const sourcePage = sourcePages[index];
    const { width, height } = sourcePage.getSize();
    contentSizeByPage[index + 1] = { width, height };

    const page = pdfDoc.addPage([width + COMMENT_GUTTER_WIDTH, height]);
    const embeddedSourcePage = await pdfDoc.embedPage(sourcePage);
    page.drawPage(embeddedSourcePage, {
      x: 0,
      y: 0,
      width,
      height,
    });

    page.drawRectangle({
      x: width,
      y: 0,
      width: COMMENT_GUTTER_WIDTH,
      height,
      color: rgb(0.985, 0.985, 0.985),
      opacity: 1,
    });
    page.drawLine({
      start: { x: width, y: 0 },
      end: { x: width, y: height },
      thickness: 0.8,
      color: rgb(0.87, 0.87, 0.87),
      opacity: 1,
    });
    pages.push(page);
  }

  for (const annotation of annotations) {
    const page = pages[annotation.pageNumber - 1];
    if (!page || !Array.isArray(annotation.rects)) continue;

    const { width: pageWidth, height: pageHeight } = page.getSize();
    const contentSize = contentSizeByPage[annotation.pageNumber];
    const width = contentSize?.width || pageWidth;
    const height = contentSize?.height || pageHeight;
    const threadColor = getBaseColorArray(annotation.color);
    const highlightFill = colorFromArray(mixColor(threadColor, [1, 1, 1], 0.2));
    const calloutBg = colorFromArray(mixColor(threadColor, [1, 1, 1], 0.85));
    const calloutBorder = colorFromArray(mixColor(threadColor, [0, 0, 0], 0.12));
    const connectorColor = colorFromArray(mixColor(threadColor, [0, 0, 0], 0.22));
    const headingColor = colorFromArray(mixColor(threadColor, [0, 0, 0], 0.4));
    const thread = commentsByAnnotation[annotation.id] || [];
    let anchor = null;

    for (const rect of annotation.rects) {
      const rectWidth = (rect.width / 100) * width;
      const rectHeight = (rect.height / 100) * height;
      if (rectWidth <= 0 || rectHeight <= 0) continue;

      const x = (rect.x / 100) * width;
      const yFromTop = (rect.y / 100) * height;
      const y = height - yFromTop - rectHeight;

      page.drawRectangle({
        x,
        y,
        width: rectWidth,
        height: rectHeight,
        color: highlightFill,
        opacity: 0.42,
      });

      if (!anchor) {
        anchor = {
          x: x + rectWidth,
          y: y + rectHeight * 0.5,
        };
      }
    }

    if (thread.length > 0 && anchor) {
      const pageKey = String(annotation.pageNumber);
      if (!placedCalloutsByPage[pageKey]) placedCalloutsByPage[pageKey] = [];
      const placed = placedCalloutsByPage[pageKey];

      const commentText = buildInlineCommentText(thread);
      const contentLines = wrapLine(commentText, 42);
      const header = `Comment (${thread.length})`;
      const boxWidth = Math.min(205, COMMENT_GUTTER_WIDTH - 18);
      const maxLinesInBox = Math.max(4, Math.floor((height - 52) / 12));
      const visibleLines = contentLines.slice(0, maxLinesInBox);
      const hiddenLines = contentLines.slice(maxLinesInBox);
      const boxHeight = 22 + visibleLines.length * 12 + 10;
      const preferredY = anchor.y - boxHeight - 10;
      const { x: boxX, y: boxY } = placeCalloutBox(
        pageWidth,
        height,
        preferredY,
        boxWidth,
        boxHeight,
        placed
      );

      page.drawRectangle({
        x: boxX,
        y: boxY,
        width: boxWidth,
        height: boxHeight,
        color: calloutBg,
        borderColor: calloutBorder,
        borderWidth: 1,
        opacity: 0.98,
      });

      page.drawText(header, {
        x: boxX + 8,
        y: boxY + boxHeight - 16,
        font: titleFont,
        size: 9,
        color: headingColor,
      });

      let textY = boxY + boxHeight - 30;
      for (const line of visibleLines) {
        page.drawText(line, {
          x: boxX + 8,
          y: textY,
          font: bodyFont,
          size: 8.5,
          color: rgb(0.15, 0.15, 0.15),
        });
        textY -= 11;
      }

      if (hiddenLines.length > 0) {
        page.drawText(`...continued (${hiddenLines.length} more lines)`, {
          x: boxX + 8,
          y: Math.max(boxY + 3, textY - 1),
          font: bodyFont,
          size: 7.5,
          color: rgb(0.38, 0.38, 0.38),
        });
        overflowEntries.push({
          pageNumber: annotation.pageNumber,
          selectedText: annotation.selectedText || '',
          lines: hiddenLines,
        });
      }

      page.drawLine({
        start: { x: Math.min(anchor.x + 2, width + 8), y: anchor.y },
        end: { x: boxX, y: boxY + boxHeight * 0.5 },
        thickness: 1,
        color: connectorColor,
        opacity: 0.9,
      });

      placed.push({ x: boxX, y: boxY, width: boxWidth, height: boxHeight });
    }
  }

  // Add continuation pages only when a comment does not fit in the right gutter box.
  if (overflowEntries.length > 0) {
    const headerFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const textFont = await pdfDoc.embedFont(StandardFonts.Helvetica);
    for (const entry of overflowEntries) {
      let page = pdfDoc.addPage([612, 792]);
      let y = 748;

      const newContinuationPage = (isCont = false) => {
        page = pdfDoc.addPage([612, 792]);
        y = 748;
        page.drawText(
          isCont
            ? `Comment Continuation (Page ${entry.pageNumber}) - cont.`
            : `Comment Continuation (Page ${entry.pageNumber})`,
          {
            x: 44,
            y,
            font: headerFont,
            size: 15,
            color: rgb(0.12, 0.12, 0.12),
          }
        );
        y -= 24;
      };

      newContinuationPage(false);
      const excerpt = (entry.selectedText || '').replace(/\s+/g, ' ').trim();
      for (const line of wrapLine(`Selected: "${excerpt}"`, 92)) {
        page.drawText(line, {
          x: 44,
          y,
          font: textFont,
          size: 10,
          color: rgb(0.2, 0.2, 0.2),
        });
        y -= 14;
      }
      y -= 8;

      for (const line of entry.lines) {
        if (y < 44) newContinuationPage(true);
        page.drawText(line, {
          x: 44,
          y,
          font: textFont,
          size: 10,
          color: rgb(0.15, 0.15, 0.15),
        });
        y -= 14;
      }
    }
  }

  return pdfDoc.save();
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

    const document = documents.find((doc) => doc.id === documentId);
    if (!document) {
      return NextResponse.json({ error: 'Document not found' }, { status: 404 });
    }

    const docAnnotations = annotations.filter((a) => a.documentId === documentId);
    const docComments = comments.filter((c) => c.documentId === documentId);
    const annotatedPdfBytes = await buildAnnotatedPdf(document, docAnnotations, docComments);

    const originalExt = getOriginalExtension(document);
    const baseName = `${document.id}-reviewed-${Date.now()}`;

    let outputBuffer = annotatedPdfBytes;
    let outputFilename = `${baseName}.pdf`;
    let outputFormat = 'pdf';

    let fallbackToPdf = false;
    let message;

    if (document.sourceType === 'office' && ['.doc', '.docx', '.ppt', '.pptx'].includes(originalExt)) {
      try {
        const converted = await convertPdfToOriginalFormat(annotatedPdfBytes, originalExt, baseName);
        outputBuffer = converted.buffer;
        outputFilename = converted.filename;
        outputFormat = converted.format || originalExt.slice(1);
      } catch (conversionError) {
        fallbackToPdf = true;
        message =
          'Original-format export is unavailable for this file; downloaded reviewed PDF instead.';
        console.warn('Office re-export failed, falling back to PDF:', conversionError);
      }
    }

    const outputPath = path.join(REVIEWED_DIR, outputFilename);
    await writeFile(outputPath, outputBuffer);

    const reviewedUrl = `/api/reviewed/${outputFilename}`;
    const updatedDocs = documents.map((doc) =>
      doc.id === documentId
        ? {
            ...doc,
            submittedAt: new Date().toISOString(),
            reviewedUrl,
            reviewedFormat: outputFormat,
          }
        : doc
    );
    await saveDocuments(updatedDocs);

    return NextResponse.json({
      success: true,
      reviewedUrl,
      format: outputFormat,
      fallbackToPdf,
      message,
      submittedAt: new Date().toISOString(),
    });
  } catch (error) {
    console.error('Submit review error:', error);
    if (isMissingLibreOfficeError(error)) {
      return NextResponse.json(
        { error: 'LibreOffice is required on the server to export reviewed DOC/PPT files (free mode).' },
        { status: 500 }
      );
    }

    if (/no .*output file was produced/i.test(error?.message || '')) {
      return NextResponse.json(
        {
          error:
            'This server could not convert reviewed PDF back to the original Office format. Install a converter that supports PDF-to-DOCX/PPTX or enable PDF fallback.',
        },
        { status: 500 }
      );
    }

    if (error?.message?.includes('Failed to convert reviewed PDF back to')) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ error: 'Failed to submit reviewed document' }, { status: 500 });
  }
}
