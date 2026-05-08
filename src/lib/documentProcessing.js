import crypto from 'crypto';
import JSZip from 'jszip';
import { XMLParser } from 'fast-xml-parser';
import { v4 as uuidv4 } from 'uuid';
import { PDFDocument, PDFName, PDFArray, PDFDict, PDFString, PDFHexString, PDFNumber } from 'pdf-lib';

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '',
  trimValues: true,
  processEntities: true,
});

const STOP_WORDS = new Set([
  'a',
  'an',
  'the',
  'and',
  'or',
  'but',
  'is',
  'are',
  'was',
  'were',
  'to',
  'of',
  'in',
  'on',
  'for',
  'with',
  'by',
  'at',
  'from',
  'as',
  'it',
  'this',
  'that',
  'be',
  'can',
  'will',
]);
export const PROCESSING_VERSION = 3;

function asArray(value) {
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
}

function walkText(node, out = []) {
  if (!node) return out;
  if (typeof node === 'string') {
    if (node.trim()) out.push(node.trim());
    return out;
  }
  if (Array.isArray(node)) {
    node.forEach((item) => walkText(item, out));
    return out;
  }
  Object.values(node).forEach((value) => walkText(value, out));
  return out;
}

function tokenize(text = '') {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/g)
    .filter((t) => t && !STOP_WORDS.has(t));
}

function makeChunks(sectionTexts, chunkSize = 900, overlap = 200) {
  const chunks = [];
  for (const section of sectionTexts) {
    const text = (section.text || '').trim();
    if (!text) continue;
    let start = 0;
    while (start < text.length) {
      const end = Math.min(text.length, start + chunkSize);
      const value = text.slice(start, end).trim();
      if (value) {
        chunks.push({
          id: uuidv4(),
          sectionId: section.id,
          sectionType: section.type,
          order: chunks.length,
          text: value,
          tokenCount: tokenize(value).length,
        });
      }
      if (end === text.length) break;
      start = Math.max(end - overlap, start + 1);
    }
  }
  return chunks;
}

async function extractPdf(buffer) {
  if (!buffer || buffer.length === 0) return { sections: [], annotations: [] };

  const doc = await PDFDocument.load(buffer);
  const pages = doc.getPages();
  const docAuthor = String(doc.getAuthor?.() || '').trim();
  const annotations = [];
  const ignoredSubtypes = new Set(['Link', 'Widget']);

  const decodeValue = (value) => {
    if (!value) return '';
    if (value instanceof PDFString || value instanceof PDFHexString) return value.decodeText();
    if (value instanceof PDFName) return value.asString();
    if (value instanceof PDFNumber) return String(value.asNumber());
    return String(value);
  };

  const readAuthorFromPopupOrParent = (dict) => {
    const popup = dict.lookup(PDFName.of('Popup'));
    if (popup instanceof PDFDict) {
      const popupTitle = decodeValue(popup.lookup(PDFName.of('T')) || '').trim();
      if (popupTitle) return popupTitle;
    }

    const parent = dict.lookup(PDFName.of('Parent'));
    if (parent instanceof PDFDict) {
      const parentTitle = decodeValue(parent.lookup(PDFName.of('T')) || '').trim();
      if (parentTitle) return parentTitle;
    }

    return '';
  };

  for (let i = 0; i < pages.length; i += 1) {
    const page = pages[i];
    const annotsObj = page.node.lookup(PDFName.of('Annots'));
    if (!(annotsObj instanceof PDFArray)) continue;
    const { width, height } = page.getSize();

    for (let j = 0; j < annotsObj.size(); j += 1) {
      const ref = annotsObj.get(j);
      const dict = page.doc.context.lookup(ref);
      if (!(dict instanceof PDFDict)) continue;

      const subtypeRaw = decodeValue(dict.lookup(PDFName.of('Subtype')) || '');
      const subtype = subtypeRaw.replace(/^\//, '');
      if (!subtype || ignoredSubtypes.has(subtype)) continue;

      const contents = decodeValue(dict.lookup(PDFName.of('Contents')) || '').trim();
      const title = decodeValue(dict.lookup(PDFName.of('T')) || '').trim();
      const resolvedAuthor =
        title || readAuthorFromPopupOrParent(dict) || docAuthor || 'Unknown';
      const rectObj = dict.lookup(PDFName.of('Rect'));

      let rects = [];
      if (rectObj instanceof PDFArray && rectObj.size() >= 4) {
        const x1 = Number(decodeValue(rectObj.get(0)));
        const y1 = Number(decodeValue(rectObj.get(1)));
        const x2 = Number(decodeValue(rectObj.get(2)));
        const y2 = Number(decodeValue(rectObj.get(3)));
        if ([x1, y1, x2, y2].every((n) => Number.isFinite(n)) && width > 0 && height > 0) {
          const minX = Math.min(x1, x2);
          const maxX = Math.max(x1, x2);
          const minY = Math.min(y1, y2);
          const maxY = Math.max(y1, y2);
          rects = [
            {
              x: (minX / width) * 100,
              y: ((height - maxY) / height) * 100,
              width: ((maxX - minX) / width) * 100,
              height: ((maxY - minY) / height) * 100,
            },
          ];
        }
      }

      const message = contents || `${subtype} annotation`;
      annotations.push({
        source: 'native',
        sourceType: 'pdf',
        pageNumber: i + 1,
        selectedText: message,
        text: message,
        author: resolvedAuthor,
        color: 'yellow',
        rects,
        nativeRef: String(ref),
      });

      console.log('[extractPdf] Native annotation metadata', {
        pageNumber: i + 1,
        subtype,
        author: resolvedAuthor,
        textPreview: message.slice(0, 140),
        rectCount: rects.length,
      });
    }
  }

  console.log('[extractPdf] Summary', {
    pageCount: pages.length,
    nativeAnnotationCount: annotations.length,
    documentAuthorFallback: docAuthor || null,
  });

  return {
    processingVersion: PROCESSING_VERSION,
    sections: [],
    annotations,
  };
}

async function extractDocx(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const sections = [];
  const annotations = [];

  const documentXml = await zip.file('word/document.xml')?.async('text');
  if (documentXml) {
    const xml = parser.parse(documentXml);
    const body = xml?.['w:document']?.['w:body'];
    const paragraphs = asArray(body?.['w:p']);
    paragraphs.forEach((p, index) => {
      const text = walkText(p).join(' ').replace(/\s+/g, ' ').trim();
      if (!text) return;
      sections.push({
        id: `paragraph-${index + 1}`,
        type: 'paragraph',
        title: `Paragraph ${index + 1}`,
        order: index + 1,
        text,
      });
    });
  }

  const commentsXml = await zip.file('word/comments.xml')?.async('text');
  if (commentsXml) {
    const xml = parser.parse(commentsXml);
    const comments = asArray(xml?.['w:comments']?.['w:comment']);
    comments.forEach((comment) => {
      const text = walkText(comment).join(' ').replace(/\s+/g, ' ').trim();
      if (!text) return;
      annotations.push({
        source: 'native',
        sourceType: 'docx',
        selectedText: '',
        text,
        author: comment.author || 'Unknown',
        color: 'yellow',
        rects: [],
        nativeRef: String(comment.id || ''),
      });
    });
  }

  console.log('[extractDocx] Summary', {
    sectionCount: sections.length,
    nativeAnnotationCount: annotations.length,
    sample: annotations.slice(0, 5).map((a) => ({
      author: a.author,
      textPreview: String(a.text || '').slice(0, 120),
    })),
  });

  return { sections, annotations };
}

async function extractPptx(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const sections = [];
  const annotations = [];

  const slideFiles = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  for (let i = 0; i < slideFiles.length; i += 1) {
    const filename = slideFiles[i];
    const xmlText = await zip.file(filename)?.async('text');
    if (!xmlText) continue;
    const xml = parser.parse(xmlText);
    const text = walkText(xml?.['p:sld']).join(' ').replace(/\s+/g, ' ').trim();
    sections.push({
      id: `slide-${i + 1}`,
      type: 'slide',
      title: `Slide ${i + 1}`,
      slideNumber: i + 1,
      text,
    });
  }

  const commentAuthorXml = await zip.file('ppt/commentAuthors.xml')?.async('text');
  const authorMap = new Map();
  if (commentAuthorXml) {
    const xml = parser.parse(commentAuthorXml);
    const authors = asArray(xml?.['p:cmAuthorLst']?.['p:cmAuthor']);
    authors.forEach((author) => {
      authorMap.set(String(author.id), author.name || 'Unknown');
    });
  }

  const commentFiles = Object.keys(zip.files)
    .filter((name) => /^ppt\/comments\/comment\d+\.xml$/i.test(name))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  for (let i = 0; i < commentFiles.length; i += 1) {
    const file = commentFiles[i];
    const xmlText = await zip.file(file)?.async('text');
    if (!xmlText) continue;
    const xml = parser.parse(xmlText);
    const comments = asArray(xml?.['p:cmLst']?.['p:cm']);
    comments.forEach((cm) => {
      const text = walkText(cm).join(' ').replace(/\s+/g, ' ').trim();
      if (!text) return;
      annotations.push({
        source: 'native',
        sourceType: 'pptx',
        selectedText: '',
        text,
        author: authorMap.get(String(cm.authorId)) || 'Unknown',
        color: 'yellow',
        rects: [],
        slideNumber: i + 1,
      });
    });
  }

  console.log('[extractPptx] Summary', {
    sectionCount: sections.length,
    nativeAnnotationCount: annotations.length,
    sample: annotations.slice(0, 5).map((a) => ({
      author: a.author,
      slideNumber: a.slideNumber,
      textPreview: String(a.text || '').slice(0, 120),
    })),
  });

  return { sections, annotations };
}

export function computeBufferHash(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export async function extractAndChunkDocument({ extension, buffer }) {
  let extracted;
  if (extension === '.pdf') {
    extracted = await extractPdf(buffer);
  } else if (extension === '.docx') {
    extracted = await extractDocx(buffer);
  } else if (extension === '.pptx') {
    extracted = await extractPptx(buffer);
  } else {
    extracted = { sections: [], annotations: [] };
  }

  const chunks = makeChunks(extracted.sections);
  return {
    processingVersion: PROCESSING_VERSION,
    sections: extracted.sections,
    chunks,
    extractedAnnotations: extracted.annotations,
    stats: {
      sectionCount: extracted.sections.length,
      chunkCount: chunks.length,
      annotationCount: extracted.annotations.length,
    },
  };
}

export function scoreChunksAgainstQuestion(chunks, question, maxResults = 5) {
  const qTokens = tokenize(question);
  if (qTokens.length === 0) return [];
  return chunks
    .map((chunk) => {
      const cTokens = tokenize(chunk.text);
      const tokenSet = new Set(cTokens);
      let score = 0;
      qTokens.forEach((t) => {
        if (tokenSet.has(t)) score += 1;
      });
      return { chunk, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, maxResults);
}

export function buildGroundedAnswer(question, rankedChunks) {
  if (!rankedChunks || rankedChunks.length === 0) {
    return {
      answer:
        'No relevant content was found in the processed document for this question. Please refine your question.',
      usedChunks: [],
      confidence: 'none',
    };
  }

  const summaryParts = rankedChunks.map((item) => item.chunk.text.slice(0, 280).trim());
  return {
    answer: `Based on the document: ${summaryParts.join(' ')}`.trim(),
    usedChunks: rankedChunks.map((item) => ({
      id: item.chunk.id,
      sectionId: item.chunk.sectionId,
      score: item.score,
      text: item.chunk.text,
    })),
    confidence: rankedChunks[0].score >= 2 ? 'medium' : 'low',
    question,
  };
}
