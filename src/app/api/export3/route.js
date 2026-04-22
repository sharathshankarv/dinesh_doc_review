import { NextResponse } from 'next/server';
import { mkdir, readFile, writeFile } from 'fs/promises';
import path from 'path';
import { PDFDocument, PDFName, PDFString, StandardFonts, rgb } from 'pdf-lib';
import { getDataDir, getUploadsDir, getReviewedDir } from '@/lib/fileStorage';

const DATA_DIR = getDataDir();
const DOCUMENTS_FILE = path.join(DATA_DIR, 'documents.json');
const ANNOTATIONS_FILE = path.join(DATA_DIR, 'annotations.json');
const COMMENTS_FILE = path.join(DATA_DIR, 'comments.json');
const UPLOADS_DIR = getUploadsDir();
const REVIEWED_DIR = getReviewedDir();

async function readJsonFile(filePath, fallbackValue) {
  try {
    const data = await readFile(filePath, 'utf-8');
    return JSON.parse(data);
  } catch {
    return fallbackValue;
  }
}

function wrapText(text, maxChars = 62) {
  if (!text) return [''];
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let current = '';
  for (const word of words) {
    if (word.length > maxChars) {
      if (current) {
        lines.push(current);
        current = '';
      }
      for (let i = 0; i < word.length; i += maxChars) {
        lines.push(word.slice(i, i + maxChars));
      }
      continue;
    }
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

/** PDF /DeviceRGB (0–1). One muted blue for every highlight — between soft and very light. */
const HIGHLIGHT_RGB = [0.72, 0.86, 1];

function colorToRgbArray() {
  return HIGHLIGHT_RGB;
}

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function addHighlightOnly(pdfDoc, page, rect, author, colorName) {
  const x1 = rect.x;
  const y1 = rect.y;
  const x2 = rect.x + rect.width;
  const y2 = rect.y + rect.height;
  const [r, g, b] = colorToRgbArray(colorName);

  // Draw highlight directly onto the page so exported PDFs keep the visible
  // marked text even in viewers that ignore /Highlight annotations.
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
    Contents: PDFString.of('Click to jump to comments at end of document.'),
    NM: PDFString.of(`annot-${Math.random().toString(36).slice(2)}`),
    IT: PDFName.of('Highlight'),
    F: 4,
  });
  const highlightRef = pdfDoc.context.register(highlightAnnotDict);
  page.node.addAnnot(highlightRef);
}

/** PDF user space: returns link destination left, top (for /XYZ) and highlight rect for drawing */
function annotationToDestAndRects(annotation, pageWidth, pageHeight) {
  if (!Array.isArray(annotation.rects) || annotation.rects.length === 0) return null;
  const first = annotation.rects[0];
  const rectWidth = (first.width / 100) * pageWidth;
  const rectHeight = (first.height / 100) * pageHeight;
  if (rectWidth <= 0 || rectHeight <= 0) return null;
  const x = (first.x / 100) * pageWidth;
  const yFromTop = (first.y / 100) * pageHeight;
  const y = pageHeight - yFromTop - rectHeight;
  const topPdf = pageHeight - yFromTop;
  const leftPdf = clamp(x - 40, 0, pageWidth - 1);
  return {
    destLeft: leftPdf,
    destTop: clamp(topPdf + 24, 0, pageHeight),
    drawRects: annotation.rects.map((r) => {
      const rw = (r.width / 100) * pageWidth;
      const rh = (r.height / 100) * pageHeight;
      const rx = (r.x / 100) * pageWidth;
      const ryFromTop = (r.y / 100) * pageHeight;
      const ry = pageHeight - ryFromTop - rh;
      return { x: rx, y: ry, width: rw, height: rh };
    }),
  };
}

function addInternalLink(pdfDoc, page, rect, destPageRef, destLeft, destTop) {
  const action = pdfDoc.context.obj({
    S: PDFName.of('GoTo'),
    D: pdfDoc.context.obj([destPageRef, PDFName.of('XYZ'), destLeft, destTop, null]),
  });
  const actionRef = pdfDoc.context.register(action);
  const linkDict = pdfDoc.context.obj({
    Type: PDFName.of('Annot'),
    Subtype: PDFName.of('Link'),
    Rect: [rect.x1, rect.y1, rect.x2, rect.y2],
    Border: [0, 0, 0],
    A: actionRef,
  });
  const linkRef = pdfDoc.context.register(linkDict);
  page.node.addAnnot(linkRef);
}

function truncate(str, max) {
  const s = String(str || '').replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  return `${s.slice(0, max - 1)}…`;
}

function truncateToFitWidth(text, font, size, maxWidth) {
  const s = String(text || '');
  if (!s) return '';
  if (font.widthOfTextAtSize(s, size) <= maxWidth) return s;
  let n = s.length;
  while (n > 0) {
    const t = `${s.slice(0, n)}…`;
    if (font.widthOfTextAtSize(t, size) <= maxWidth) return t;
    n -= 1;
  }
  return '…';
}

/** Split author / timestamp to fit row; name truncates first, then timestamp if needed. */
function fitAuthorAndTimestamp(author, ts, font, fontBold, maxWidth) {
  const auth0 = (author || 'Unknown').trim() || 'Unknown';
  if (!ts) {
    const authDraw = truncateToFitWidth(auth0, fontBold, 9, maxWidth);
    return {
      authorDraw: authDraw,
      tsText: '',
      authorW: fontBold.widthOfTextAtSize(authDraw, 9),
    };
  }
  const gap = 6;
  let tsText = ` · ${ts}`;
  let tsW = font.widthOfTextAtSize(tsText, 8);
  let authBudget = maxWidth - tsW - gap;
  if (authBudget < 28) {
    tsText = truncateToFitWidth(tsText, font, 8, Math.max(36, maxWidth - 36));
    tsW = font.widthOfTextAtSize(tsText, 8);
    authBudget = maxWidth - tsW - gap;
  }
  const authDraw = truncateToFitWidth(auth0, fontBold, 9, Math.max(22, authBudget));
  const authorW = fontBold.widthOfTextAtSize(authDraw, 9);
  return { authorDraw: authDraw, tsText, authorW };
}

function getCommentEntriesForAppendix(thread) {
  if (!thread || thread.length === 0) return [];
  return [...thread]
    .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))
    .map((c) => ({
      author: c.author || 'Unknown',
      ts: c.createdAt
        ? new Date(c.createdAt).toLocaleString('en-US', {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
            hour: 'numeric',
            minute: '2-digit',
          })
        : '',
      lines: wrapText((c.text || '').trim() || '—', 72),
    }));
}

const APPENDIX_MARGIN = 48;
const APPENDIX_BOTTOM_MIN = 62;
const APPENDIX_BODY_SIZE = 10.5;
const APPENDIX_LINK_SIZE = 10;
const APPENDIX_CARD_GAP = 16;
const APPENDIX_CARD_INSET = 20;
const APPENDIX_TITLE_BLOCK = 66;

/** Vertical rhythm for cards — keep computeAppendixCardHeight + draw loop aligned. */
const APPENDIX_CARD_UI = {
  padTop: 15,
  headLineH: 15,
  afterHead: 12,
  sepH: 4,
  threadTop: 8,
  threadSectionLabelH: 10,
  emptyLineH: 14,
  authorH: 15,
  bodyLineH: 14,
  replyGap: 10,
  caseRefGap: 6,
  caseRefH: 10,
  beforeLink: 12,
  belowLink: 18,
  accentW: 3,
  chipPadX: 12,
  chipH: 15,
  pageLabelSize: 9,
  headSize: 11.5,
};

/** Highlight as title + page chip on row 1; must match appendix draw loop. */
function buildAppendixHeading(annotation, pageW, font, fontBold) {
  const innerL = APPENDIX_MARGIN + APPENDIX_CARD_INSET;
  const innerR = pageW - APPENDIX_MARGIN - APPENDIX_CARD_INSET;
  const pageLabel = `p.${annotation.pageNumber}`;
  const plw = font.widthOfTextAtSize(pageLabel, APPENDIX_CARD_UI.pageLabelSize);
  const chipW = plw + APPENDIX_CARD_UI.chipPadX;
  const budget = Math.max(64, innerR - innerL - chipW - 10);
  const raw = (annotation.selectedText || '').trim();
  const display = raw ? truncate(raw, 320) : 'No selection captured';
  const wrapped = wrapText(display, 74);
  const firstOrig = wrapped[0] || display;
  const firstFit = truncateToFitWidth(firstOrig, fontBold, APPENDIX_CARD_UI.headSize, budget);
  const chipTextX = innerR - chipW + (chipW - plw) / 2;
  return {
    firstLine: firstFit,
    restLines: wrapped.slice(1),
    pageLabel,
    innerL,
    innerR,
    pageLabelWidth: plw,
    chipW,
    chipTextX,
  };
}

/** Vertical span of one appendix card; must match the appendix draw loop. */
function computeAppendixCardHeight(annotation, entries, pageW, font, fontBold, cardIndex, totalCards) {
  const u = APPENDIX_CARD_UI;
  const heading = buildAppendixHeading(annotation, pageW, font, fontBold);
  const headLines = 1 + heading.restLines.length;
  let h = u.padTop + headLines * u.headLineH + u.afterHead + u.sepH + u.threadTop;

  if (entries.length > 0) {
    h += u.threadSectionLabelH;
  }

  if (!entries.length) {
    h += u.emptyLineH;
  } else {
    for (const e of entries) {
      h += u.authorH + e.lines.length * u.bodyLineH + u.replyGap;
    }
    h -= u.replyGap;
  }

  if (totalCards > 1) {
    h += u.caseRefGap + u.caseRefH;
  }

  h += u.beforeLink + u.belowLink;
  return h;
}

/**
 * Mirrors appendix layout to assign each annotation a GoTo destination on the appendix pages.
 * Must stay in sync with drawAppendixCards.
 */
function measureAppendixDestinations(sortedAnnotations, commentsByAnnotation, pageW, pageH, font, fontBold) {
  const margin = APPENDIX_MARGIN;
  const bottomMin = APPENDIX_BOTTOM_MIN;

  let pageSlot = 0;
  let cursorY = pageH - margin;
  const destByAnnotationId = new Map();

  const ensureSpace = (needed) => {
    if (cursorY - needed < bottomMin) {
      pageSlot += 1;
      cursorY = pageH - margin;
    }
  };

  ensureSpace(APPENDIX_TITLE_BLOCK + 8);
  cursorY -= APPENDIX_TITLE_BLOCK;

  if (sortedAnnotations.length === 0) {
    return { destByAnnotationId, appendixPageCount: pageSlot + 1 };
  }

  for (let i = 0; i < sortedAnnotations.length; i += 1) {
    const annotation = sortedAnnotations[i];
    const thread = commentsByAnnotation[annotation.id] || [];
    const entries = getCommentEntriesForAppendix(thread);
    const h = computeAppendixCardHeight(
      annotation,
      entries,
      pageW,
      font,
      fontBold,
      i,
      sortedAnnotations.length
    );

    const cardGap = i === 0 ? 4 : APPENDIX_CARD_GAP;
    cursorY -= cardGap;
    ensureSpace(h + 8);

    const rectTop = cursorY;
    const rectBottom = rectTop - h;
    const boxUpperY = rectTop - 2;

    destByAnnotationId.set(annotation.id, {
      appendixPageSlot: pageSlot,
      destLeft: margin + APPENDIX_CARD_INSET,
      destTop: clamp(boxUpperY + 16, 0, pageH),
    });

    cursorY = rectBottom - 6;
  }

  return { destByAnnotationId, appendixPageCount: pageSlot + 1 };
}

async function buildAppendixCommentsPdf(document, annotations, comments) {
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

  const sortedAnnotations = [...annotations].sort((a, b) => {
    if (a.pageNumber !== b.pageNumber) return a.pageNumber - b.pageNumber;
    const ay = Array.isArray(a.rects) && a.rects[0] ? a.rects[0].y : 0;
    const by = Array.isArray(b.rects) && b.rects[0] ? b.rects[0].y : 0;
    return ay - by;
  });

  const refPage = pages[0];
  const { width: pageW, height: pageH } = refPage.getSize();

  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const { destByAnnotationId, appendixPageCount } = measureAppendixDestinations(
    sortedAnnotations,
    commentsByAnnotation,
    pageW,
    pageH,
    font,
    fontBold
  );

  const appendixPages = [];
  for (let p = 0; p < appendixPageCount; p += 1) {
    appendixPages.push(pdfDoc.addPage([pageW, pageH]));
  }

  for (const annotation of sortedAnnotations) {
    const page = pages[annotation.pageNumber - 1];
    if (!page) continue;
    const { width, height } = page.getSize();
    const mapped = annotationToDestAndRects(annotation, width, height);
    if (!mapped) continue;
    const author = annotation.author || 'Reviewer';
    const appendixDest = destByAnnotationId.get(annotation.id);
    const appendixPageRef =
      appendixDest != null ? appendixPages[appendixDest.appendixPageSlot]?.ref : null;

    for (const rect of mapped.drawRects) {
      addHighlightOnly(pdfDoc, page, rect, author, annotation.color);
      if (appendixPageRef) {
        addInternalLink(
          pdfDoc,
          page,
          {
            x1: rect.x,
            y1: rect.y,
            x2: rect.x + rect.width,
            y2: rect.y + rect.height,
          },
          appendixPageRef,
          appendixDest.destLeft,
          appendixDest.destTop
        );
      }
    }
  }

  const margin = APPENDIX_MARGIN;
  const bottomMin = APPENDIX_BOTTOM_MIN;
  const bodySize = APPENDIX_BODY_SIZE;
  const linkSize = APPENDIX_LINK_SIZE;
  const innerX = margin + APPENDIX_CARD_INSET;

  let pageSlot = 0;
  let appendixPage = appendixPages[0];
  let cursorY = pageH - margin;

  const ensureSpace = (needed) => {
    if (cursorY - needed < bottomMin) {
      pageSlot += 1;
      appendixPage = appendixPages[pageSlot];
      cursorY = pageH - margin;
    }
  };

  ensureSpace(APPENDIX_TITLE_BLOCK + 8);
  appendixPage.drawText('Comments appendix', {
    x: margin,
    y: cursorY,
    size: 17,
    font: fontBold,
    color: rgb(0.06, 0.07, 0.1),
  });
  cursorY -= 22;
  appendixPage.drawText(
    'Structured review: excerpt, conversation, and return navigation to the source page.',
    {
      x: margin,
      y: cursorY,
      size: 8.5,
      font,
      color: rgb(0.4, 0.42, 0.48),
    }
  );
  cursorY -= 13;
  appendixPage.drawText(truncate(document.name || 'Untitled document', 110), {
    x: margin,
    y: cursorY,
    size: 9,
    font: fontBold,
    color: rgb(0.24, 0.26, 0.32),
  });
  cursorY -= 14;
  appendixPage.drawLine({
    start: { x: margin, y: cursorY },
    end: { x: pageW - margin, y: cursorY },
    thickness: 0.65,
    color: rgb(0.88, 0.9, 0.93),
  });
  cursorY -= 16;

  if (sortedAnnotations.length === 0) {
    appendixPage.drawText('No review items to list for this file.', {
      x: margin,
      y: cursorY,
      size: bodySize,
      font,
      color: rgb(0.45, 0.47, 0.52),
    });
  }

  for (let i = 0; i < sortedAnnotations.length; i += 1) {
    const annotation = sortedAnnotations[i];
    const targetPage = pages[annotation.pageNumber - 1];
    const thread = commentsByAnnotation[annotation.id] || [];
    const entries = getCommentEntriesForAppendix(thread);
    const h = computeAppendixCardHeight(
      annotation,
      entries,
      pageW,
      font,
      fontBold,
      i,
      sortedAnnotations.length
    );

    const cardGap = i === 0 ? 4 : APPENDIX_CARD_GAP;
    cursorY -= cardGap;
    ensureSpace(h + 8);

    const rectTop = cursorY;
    const rectBottom = rectTop - h;
    const boxUpperY = rectTop - 2;
    const u = APPENDIX_CARD_UI;
    const cardW = pageW - 2 * margin;

    const cSurface = rgb(0.995, 0.996, 0.998);
    const cBorder = rgb(0.84, 0.87, 0.92);
    const cShadow = rgb(0.78, 0.8, 0.85);
    const cAccent = rgb(0.18, 0.42, 0.94);
    const cInk = rgb(0.07, 0.08, 0.11);
    const cInkSoft = rgb(0.35, 0.37, 0.43);
    const cMeta = rgb(0.34, 0.36, 0.42);
    const cBody = rgb(0.22, 0.24, 0.3);
    const cMuted = rgb(0.5, 0.52, 0.57);
    const cDivider = rgb(0.89, 0.91, 0.94);
    const cChipBg = rgb(0.92, 0.94, 0.99);
    const cChipBorder = rgb(0.78, 0.82, 0.9);
    const cLink = rgb(0.12, 0.38, 0.88);
    const cName = rgb(0.06, 0.07, 0.1);
    const cNamePill = rgb(1, 0.94, 0.62);
    const cNamePillBorder = rgb(0.82, 0.62, 0.12);
    const cExcerptBg = rgb(0.99, 0.995, 1);

    appendixPage.drawRectangle({
      x: margin + 1.2,
      y: rectBottom - 1.6,
      width: cardW,
      height: h,
      color: cShadow,
      opacity: 0.28,
      borderWidth: 0,
    });
    appendixPage.drawRectangle({
      x: margin,
      y: rectBottom,
      width: cardW,
      height: h,
      color: cSurface,
      borderColor: cBorder,
      borderWidth: 0.55,
    });
    appendixPage.drawRectangle({
      x: margin,
      y: rectBottom,
      width: u.accentW,
      height: h,
      color: cAccent,
      borderWidth: 0,
    });

    let y = rectTop - u.padTop;
    const head = buildAppendixHeading(annotation, pageW, font, fontBold);
    const headLineCount = 1 + head.restLines.length;
    const excerptTop = rectTop;
    const excerptBottom = y - headLineCount * u.headLineH + 2;
    const excerptH = Math.max(10, excerptTop - excerptBottom);
    appendixPage.drawRectangle({
      x: head.innerL - 6,
      y: excerptBottom,
      width: head.innerR - head.innerL + 12,
      height: excerptH,
      color: cExcerptBg,
      borderColor: rgb(0.9, 0.92, 0.96),
      borderWidth: 0.3,
      opacity: 0.5,
    });

    const chipBottom = y - 4;
    appendixPage.drawRectangle({
      x: head.innerR - head.chipW,
      y: chipBottom,
      width: head.chipW,
      height: u.chipH,
      color: cChipBg,
      borderColor: cChipBorder,
      borderWidth: 0.35,
    });
    appendixPage.drawText(head.firstLine, {
      x: head.innerL,
      y,
      size: u.headSize,
      font: fontBold,
      color: cInk,
    });
    appendixPage.drawText(head.pageLabel, {
      x: head.chipTextX,
      y,
      size: u.pageLabelSize,
      font,
      color: cInkSoft,
    });

    y -= u.headLineH;
    for (const hl of head.restLines) {
      appendixPage.drawText(hl, {
        x: head.innerL,
        y,
        size: u.headSize,
        font: fontBold,
        color: cInk,
      });
      y -= u.headLineH;
    }

    y -= u.afterHead;
    appendixPage.drawLine({
      start: { x: head.innerL, y },
      end: { x: head.innerR, y },
      thickness: 0.5,
      color: cDivider,
    });
    y -= u.sepH + u.threadTop;

    const threadX = innerX + 10;
    const bodyX = threadX + 8;
    const cSection = rgb(0.38, 0.4, 0.46);

    if (entries.length > 0) {
      const n = entries.length;
      const rightCount = `${n} ${n === 1 ? 'message' : 'messages'}`;
      appendixPage.drawText('Conversation', {
        x: threadX,
        y,
        size: 8,
        font: fontBold,
        color: cSection,
      });
      const countW = font.widthOfTextAtSize(rightCount, 8);
      appendixPage.drawText(rightCount, {
        x: head.innerR - countW,
        y,
        size: 8,
        font,
        color: cMuted,
      });
      y -= u.threadSectionLabelH;
    }

    if (!entries.length) {
      appendixPage.drawText('No messages in this thread.', {
        x: threadX,
        y,
        size: bodySize,
        font,
        color: cMuted,
      });
      y -= u.emptyLineH;
    } else {
      for (let e = 0; e < entries.length; e += 1) {
        if (e > 0) {
          y -= 4;
          appendixPage.drawLine({
            start: { x: threadX, y },
            end: { x: head.innerR, y },
            thickness: 0.35,
            color: cDivider,
            opacity: 0.8,
          });
          y -= 6;
        }
        const entry = entries[e];
        const whoMax = pageW - margin - APPENDIX_CARD_INSET - threadX - 12;
        const { authorDraw, tsText, authorW } = fitAuthorAndTimestamp(
          entry.author,
          entry.ts,
          font,
          fontBold,
          whoMax
        );
        const nameSize = 9;
        const pillPadX = 6;
        const pillH = 14;
        const pillBottomY = y - 4;
        const pillW = authorW + pillPadX * 2;
        appendixPage.drawRectangle({
          x: threadX,
          y: pillBottomY,
          width: pillW,
          height: pillH,
          color: cNamePill,
          borderColor: cNamePillBorder,
          borderWidth: 0.45,
        });
        appendixPage.drawText(authorDraw, {
          x: threadX + pillPadX,
          y,
          size: nameSize,
          font: fontBold,
          color: cName,
        });
        if (tsText) {
          appendixPage.drawText(tsText, {
            x: threadX + pillW + 6,
            y: y - 0.5,
            size: 8,
            font,
            color: cMuted,
          });
        }
        y -= u.authorH;
        for (const line of entry.lines) {
          appendixPage.drawText(line, {
            x: bodyX,
            y,
            size: bodySize,
            font,
            color: cBody,
          });
          y -= u.bodyLineH;
        }
      }
    }

    if (sortedAnnotations.length > 1) {
      y -= u.caseRefGap;
      const refLine = `Review item ${i + 1} of ${sortedAnnotations.length}`;
      appendixPage.drawText(refLine, {
        x: threadX,
        y,
        size: 8,
        font,
        color: cMuted,
      });
      y -= u.caseRefH;
    }

    y -= u.beforeLink;
    const linkLabel = 'View in document';
    const linkWidth = font.widthOfTextAtSize(linkLabel, linkSize);
    appendixPage.drawText(linkLabel, {
      x: threadX,
      y,
      size: linkSize,
      font,
      color: cLink,
    });
    appendixPage.drawLine({
      start: { x: threadX, y: y - 1 },
      end: { x: threadX + linkWidth, y: y - 1 },
      thickness: 0.5,
      color: cLink,
      opacity: 0.85,
    });

    if (targetPage) {
      const { width: tw, height: th } = targetPage.getSize();
      const mapped = annotationToDestAndRects(annotation, tw, th);
      if (mapped) {
        addInternalLink(
          pdfDoc,
          appendixPage,
          {
            x1: margin + 2,
            y1: rectBottom,
            x2: pageW - margin - 2,
            y2: boxUpperY,
          },
          targetPage.ref,
          mapped.destLeft,
          mapped.destTop
        );
      }
    }

    cursorY = rectBottom - 6;
  }

  const footerFs = 7.5;
  const footerColor = rgb(0.46, 0.48, 0.52);
  const generated = new Date().toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
  const docFoot = document.name || 'Untitled document';
  const apTotal = appendixPages.length;
  appendixPages.forEach((ap, pi) => {
    const right = `Appendix ${pi + 1} / ${apTotal}`;
    const rightW = font.widthOfTextAtSize(right, footerFs);
    const leftRaw = `${docFoot} · ${generated}`;
    const maxLeft = pageW - 2 * margin - rightW - 14;
    const left = truncateToFitWidth(leftRaw, font, footerFs, Math.max(80, maxLeft));
    ap.drawText(left, {
      x: margin,
      y: 26,
      size: footerFs,
      font,
      color: footerColor,
    });
    ap.drawText(right, {
      x: pageW - margin - rightW,
      y: 26,
      size: footerFs,
      font,
      color: footerColor,
    });
  });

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
    const pdfBytes = await buildAppendixCommentsPdf(document, docAnnotations, docComments);

    const outputFilename = `${document.id}-appendix-comments-${Date.now()}.pdf`;
    const outputPath = path.join(REVIEWED_DIR, outputFilename);
    await writeFile(outputPath, pdfBytes);

    return NextResponse.json({
      success: true,
      reviewedUrl: `/api/reviewed/${outputFilename}`,
      format: 'pdf',
      submittedAt: new Date().toISOString(),
    });
  } catch (error) {
    console.error('Export3 error:', error);
    return NextResponse.json({ error: 'Failed to create appendix comments PDF' }, { status: 500 });
  }
}
