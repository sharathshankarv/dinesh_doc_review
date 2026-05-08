import { NextResponse } from 'next/server';
import { mkdir, readFile, writeFile } from 'fs/promises';
import path from 'path';
import { PDFDocument, PDFName, PDFString, PDFArray, PDFDict, rgb } from 'pdf-lib';
import { getDataDir, getUploadsDir, getReviewedDir } from '@/lib/fileStorage';

const DATA_DIR = getDataDir();
const DOCUMENTS_FILE = path.join(DATA_DIR, 'documents.json');
const ANNOTATIONS_FILE = path.join(DATA_DIR, 'annotations.json');
const COMMENTS_FILE = path.join(DATA_DIR, 'comments.json');
const UPLOADS_DIR = getUploadsDir();
const REVIEWED_DIR = getReviewedDir();

const HIGHLIGHT_RGB = [0.72, 0.86, 1];

async function readJsonFile(filePath, fallbackValue) {
  try {
    const data = await readFile(filePath, 'utf-8');
    return JSON.parse(data);
  } catch {
    return fallbackValue;
  }
}

function threadToAnnotationText(annotation, threadComments) {
  const selected = String(annotation?.selectedText || '').trim() || '(no selection text)';
  const comments = Array.isArray(threadComments) ? threadComments : [];
  if (comments.length === 0) return `Selected text: ${selected}`;
  const root = comments[0];
  const rootAuthor = root?.author || annotation?.author || 'Reviewer';
  const rootBody = String(root?.text || '').trim() || '(empty)';
  const lines = [`Selected text: ${selected}`, '', `${rootAuthor}: ${rootBody}`];
  if (comments.length > 1) {
    lines.push('', 'Replies:');
    for (const reply of comments.slice(1)) {
      const author = reply?.author || 'Reviewer';
      const body = String(reply?.text || '').trim() || '(empty)';
      lines.push(`${author}: ${body}`);
    }
  }
  return lines.join('\n');
}

function addHighlightComment(pdfDoc, page, rect, author, contentsText) {
  const x1 = rect.x;
  const y1 = rect.y;
  const x2 = rect.x + rect.width;
  const y2 = rect.y + rect.height;
  const [r, g, b] = HIGHLIGHT_RGB;

  page.drawRectangle({
    x: rect.x,
    y: rect.y,
    width: rect.width,
    height: rect.height,
    color: rgb(r, g, b),
    opacity: 0.38,
    borderWidth: 0,
  });

  const highlightAnnotDict = pdfDoc.context.obj({
    Type: PDFName.of('Annot'),
    Subtype: PDFName.of('Highlight'),
    Rect: [x1, y1, x2, y2],
    QuadPoints: [x1, y2, x2, y2, x1, y1, x2, y1],
    C: [r, g, b],
    T: PDFString.of(author || 'Reviewer'),
    Contents: PDFString.of(contentsText || ''),
    NM: PDFString.of(`annot-${Math.random().toString(36).slice(2)}`),
    IT: PDFName.of('Highlight'),
    F: 4,
  });
  const highlightRef = pdfDoc.context.register(highlightAnnotDict);
  page.node.addAnnot(highlightRef);
}

function annotationToRects(annotation, pageWidth, pageHeight) {
  if (!Array.isArray(annotation.rects) || annotation.rects.length === 0) return [];
  return annotation.rects
    .map((r) => {
      const rw = (r.width / 100) * pageWidth;
      const rh = (r.height / 100) * pageHeight;
      const rx = (r.x / 100) * pageWidth;
      const ryFromTop = (r.y / 100) * pageHeight;
      const ry = pageHeight - ryFromTop - rh;
      return { x: rx, y: ry, width: rw, height: rh };
    })
    .filter((r) => r.width > 0 && r.height > 0);
}

function rectFromPdfAnnotDict(dict) {
  const rectObj = dict.lookup(PDFName.of('Rect'));
  if (!(rectObj instanceof PDFArray) || rectObj.size() < 4) return null;
  const x1 = Number(rectObj.get(0)?.asNumber?.());
  const y1 = Number(rectObj.get(1)?.asNumber?.());
  const x2 = Number(rectObj.get(2)?.asNumber?.());
  const y2 = Number(rectObj.get(3)?.asNumber?.());
  if (![x1, y1, x2, y2].every((n) => Number.isFinite(n))) return null;
  return {
    x: Math.min(x1, x2),
    y: Math.min(y1, y2),
    width: Math.abs(x2 - x1),
    height: Math.abs(y2 - y1),
  };
}

function rectCenter(rect) {
  return {
    x: rect.x + rect.width / 2,
    y: rect.y + rect.height / 2,
  };
}

function squaredDistance(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return dx * dx + dy * dy;
}

function setAnnotationText(dict, author, text) {
  dict.set(PDFName.of('T'), PDFString.of(author || 'Reviewer'));
  dict.set(PDFName.of('Contents'), PDFString.of(text || ''));

  const parent = dict.lookup(PDFName.of('Parent'));
  if (parent instanceof PDFDict) {
    parent.set(PDFName.of('T'), PDFString.of(author || 'Reviewer'));
    parent.set(PDFName.of('Contents'), PDFString.of(text || ''));
  }
}

function updateNativeAnnotationTexts(pdfDoc, nativeAnnotations, commentsByAnnotation) {
  const pages = pdfDoc.getPages();
  const usedRefKeys = new Set();
  let updatedCount = 0;

  for (const annotation of nativeAnnotations) {
    const page = pages[(annotation.pageNumber || 1) - 1];
    if (!page) continue;
    const annotsObj = page.node.lookup(PDFName.of('Annots'));
    if (!(annotsObj instanceof PDFArray)) continue;

    const thread = (commentsByAnnotation[annotation.id] || []).sort(
      (a, b) => new Date(a.createdAt) - new Date(b.createdAt)
    );
    const contentsText = threadToAnnotationText(annotation, thread);
    const author = annotation.author || thread[0]?.author || 'Reviewer';

    let targetRef = null;
    let targetDict = null;

    const directRefKey = annotation.nativeRef ? String(annotation.nativeRef).trim() : '';
    if (directRefKey) {
      for (let i = 0; i < annotsObj.size(); i += 1) {
        const ref = annotsObj.get(i);
        const refKey = String(ref);
        if (refKey !== directRefKey || usedRefKeys.has(refKey)) continue;
        const dict = page.doc.context.lookup(ref);
        if (dict instanceof PDFDict) {
          targetRef = ref;
          targetDict = dict;
          break;
        }
      }
    }

    // Fallback for older imported annotations that do not have nativeRef stored.
    if (!targetDict && Array.isArray(annotation.rects) && annotation.rects.length > 0) {
      const { width, height } = page.getSize();
      const desiredRects = annotationToRects(annotation, width, height);
      const desired = desiredRects[0];
      if (desired) {
        const desiredCenter = rectCenter(desired);
        let best = null;
        for (let i = 0; i < annotsObj.size(); i += 1) {
          const ref = annotsObj.get(i);
          const refKey = String(ref);
          if (usedRefKeys.has(refKey)) continue;
          const dict = page.doc.context.lookup(ref);
          if (!(dict instanceof PDFDict)) continue;
          const subtype = String(dict.lookup(PDFName.of('Subtype')) || '');
          if (subtype === '/Link' || subtype === '/Widget') continue;
          const existingRect = rectFromPdfAnnotDict(dict);
          if (!existingRect) continue;
          const dist = squaredDistance(desiredCenter, rectCenter(existingRect));
          if (!best || dist < best.dist) {
            best = { ref, dict, refKey, dist };
          }
        }
        if (best) {
          targetRef = best.ref;
          targetDict = best.dict;
        }
      }
    }

    if (targetDict) {
      const refKey = String(targetRef);
      console.log('[export-pdf-comments] Native annotation match', {
        annotationId: annotation.id,
        pageNumber: annotation.pageNumber,
        nativeRef: annotation.nativeRef || null,
        matchedRef: refKey,
        author,
        contentsPreview: String(contentsText || '').slice(0, 180),
      });
      setAnnotationText(targetDict, author, contentsText);
      usedRefKeys.add(refKey);
      updatedCount += 1;
    } else {
      console.log('[export-pdf-comments] Native annotation NOT matched', {
        annotationId: annotation.id,
        pageNumber: annotation.pageNumber,
        nativeRef: annotation.nativeRef || null,
        hasRects: Array.isArray(annotation.rects) && annotation.rects.length > 0,
      });
    }
  }

  return updatedCount;
}

async function buildPdfWithEmbeddedComments(document, annotations, comments) {
  const sourcePdfPath = path.join(UPLOADS_DIR, document.filename);
  const sourcePdfBytes = await readFile(sourcePdfPath);
  const pdfDoc = await PDFDocument.load(sourcePdfBytes);
  const pages = pdfDoc.getPages();
  if (pages.length === 0) throw new Error('PDF has no pages');

  const commentsByAnnotation = comments.reduce((acc, comment) => {
    if (!acc[comment.annotationId]) acc[comment.annotationId] = [];
    acc[comment.annotationId].push(comment);
    return acc;
  }, {});

  const nativeAnnotations = annotations.filter((a) => a.source === 'native');
  const nonNativeAnnotations = annotations.filter((a) => a.source !== 'native');

  const updatedNativeCount = updateNativeAnnotationTexts(
    pdfDoc,
    nativeAnnotations,
    commentsByAnnotation
  );
  console.log('[export-pdf-comments] Updated native annotations', {
    documentId: document.id,
    updatedNativeCount,
    nativeCount: nativeAnnotations.length,
  });

  const sortedAnnotations = [...nonNativeAnnotations].sort((a, b) => {
    if (a.pageNumber !== b.pageNumber) return a.pageNumber - b.pageNumber;
    const ay = Array.isArray(a.rects) && a.rects[0] ? a.rects[0].y : 0;
    const by = Array.isArray(b.rects) && b.rects[0] ? b.rects[0].y : 0;
    return ay - by;
  });

  for (const annotation of sortedAnnotations) {
    const page = pages[annotation.pageNumber - 1];
    if (!page) continue;
    const { width, height } = page.getSize();
    const drawRects = annotationToRects(annotation, width, height);
    if (drawRects.length === 0) continue;

    const thread = (commentsByAnnotation[annotation.id] || []).sort(
      (a, b) => new Date(a.createdAt) - new Date(b.createdAt)
    );
    const contentsText = threadToAnnotationText(annotation, thread);
    const author = annotation.author || thread[0]?.author || 'Reviewer';

    for (const rect of drawRects) {
      addHighlightComment(pdfDoc, page, rect, author, contentsText);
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

    const pdfAnnotations = annotations.filter(
      (a) => a.documentId === documentId && (a.editorKind == null || a.editorKind === 'pdf')
    );
    const docComments = comments.filter((c) => c.documentId === documentId);
    console.log('[export-pdf-comments] Input payload', {
      documentId,
      annotationCount: pdfAnnotations.length,
      commentCount: docComments.length,
      annotationSample: pdfAnnotations.slice(0, 5).map((a) => ({
        id: a.id,
        pageNumber: a.pageNumber,
        source: a.source,
        sourceType: a.sourceType,
        nativeRef: a.nativeRef || null,
        selectedTextPreview: String(a.selectedText || '').slice(0, 120),
      })),
      commentSample: docComments.slice(0, 5).map((c) => ({
        id: c.id,
        annotationId: c.annotationId,
        author: c.author,
        textPreview: String(c.text || '').slice(0, 120),
        updatedAt: c.updatedAt || null,
      })),
    });
    const pdfBytes = await buildPdfWithEmbeddedComments(document, pdfAnnotations, docComments);

    const outputFilename = `${document.id}-review-comments-${Date.now()}.pdf`;
    const outputPath = path.join(REVIEWED_DIR, outputFilename);
    await writeFile(outputPath, pdfBytes);

    return NextResponse.json({
      success: true,
      reviewedUrl: `/api/reviewed/${outputFilename}`,
      format: 'pdf',
      submittedAt: new Date().toISOString(),
    });
  } catch (error) {
    console.error('Export pdf comments error:', error);
    return NextResponse.json({ error: 'Failed to export PDF comments' }, { status: 500 });
  }
}
