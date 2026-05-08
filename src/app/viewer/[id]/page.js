'use client';

import dynamic from 'next/dynamic';
import { useState, useEffect, useCallback, useMemo, use, useRef } from 'react';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  ZoomIn,
  ZoomOut,
  MessageCirclePlus,
  ScrollText,
} from 'lucide-react';

const PDFViewer = dynamic(() => import('@/components/PDFViewer'), {
  ssr: false,
  loading: () => (
    <div className="pdf-loading">
      <div className="loading-spinner" />
      <p>Loading PDF viewer...</p>
    </div>
  ),
});

const DocxViewer = dynamic(() => import('@/components/DocxViewer'), {
  ssr: false,
  loading: () => (
    <div className="pdf-loading">
      <div className="loading-spinner" />
      <p>Loading Word document…</p>
    </div>
  ),
});
const PptOfficeViewer = dynamic(() => import('@/components/PptOfficeViewer'), {
  ssr: false,
  loading: () => (
    <div className="pdf-loading">
      <div className="loading-spinner" />
      <p>Loading accurate PPT view…</p>
    </div>
  ),
});
import CommentSidebar from '@/components/CommentSidebar';
import CommentPopover from '@/components/CommentPopover';
import UsernameModal from '@/components/UsernameModal';
import { useUser } from '@/hooks/useUser';
import { useAnnotations } from '@/hooks/useAnnotations';
import { useComments } from '@/hooks/useComments';
import { useTextSelection } from '@/hooks/useTextSelection';
import { v4 as uuidv4 } from 'uuid';

const ANNOTATION_COLOR_CYCLE = ['yellow', 'blue', 'green', 'pink', 'purple', 'orange'];

/** PPTX “Exact” (Office Web Viewer). Set `true` to show the toggle again. */
const PPTX_EXACT_MODE_ENABLED = false;

export default function ViewerPage({ params }) {
  const resolvedParams = use(params);
  const documentId = resolvedParams.id;
  const router = useRouter();
  const { username, userColor, setUsername, needsUsername, isReady } = useUser();

  const [document, setDocument] = useState(null);
  const [docLoading, setDocLoading] = useState(true);
  const [scale, setScale] = useState(1.0);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [activeAnnotationId, setActiveAnnotationId] = useState(null);
  const [showPopover, setShowPopover] = useState(false);
  const [popoverData, setPopoverData] = useState(null);
  const [colorIndex, setColorIndex] = useState(0);
  const [exportingAppendix, setExportingAppendix] = useState(false);
  const [exportingPptxComments, setExportingPptxComments] = useState(false);
  const [exportingDocxComments, setExportingDocxComments] = useState(false);
  const [exportingPdfComments, setExportingPdfComments] = useState(false);
  const [exportingPdfGutterComments, setExportingPdfGutterComments] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [pptxViewMode, setPptxViewMode] = useState('annotate');
  const [publicPptxUrl, setPublicPptxUrl] = useState(null);
  const [pptxExactViewError, setPptxExactViewError] = useState('');
  const docxViewerRef = useRef(null);

  const { annotations, addAnnotation, updateAnnotation, getAnnotationsForPage } = useAnnotations(documentId);
  const { addComment, updateComment, getCommentsForAnnotation, getCommentCount } = useComments(documentId);
  const { selection, tooltipPosition, handleMouseUp, clearSelection } = useTextSelection();

  useEffect(() => {
    async function fetchDoc() {
      try {
        const res = await fetch('/api/documents');
        if (res.ok) {
          const docs = await res.json();
          const doc = docs.find((d) => d.id === documentId);
          if (doc) {
            setDocument(doc);
          } else {
            router.push('/');
          }
        }
      } catch (err) {
        console.error('Error fetching document:', err);
      } finally {
        setDocLoading(false);
      }
    }
    fetchDoc();
  }, [documentId, router]);

  const viewMode =
    document?.originalExtension?.toLowerCase() === '.docx'
      ? document.viewMode || 'pdf'
      : 'pdf';
  const isDocxMode = Boolean(document?.docxUrl && viewMode === 'docx');
  const isPptxMode = Boolean(document?.pptxUrl && document?.originalExtension?.toLowerCase() === '.pptx');
  const isPptxExactMode = isPptxMode && PPTX_EXACT_MODE_ENABLED && pptxViewMode === 'exact';

  useEffect(() => {
    if (!PPTX_EXACT_MODE_ENABLED) {
      setPublicPptxUrl(null);
      setPptxExactViewError('');
      if (pptxViewMode === 'exact') setPptxViewMode('annotate');
      return;
    }

    if (!isPptxMode || !document?.pptxUrl || typeof window === 'undefined') {
      setPublicPptxUrl(null);
      setPptxExactViewError('');
      return;
    }

    const host = window.location.hostname || '';
    const isLocalHost =
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host.endsWith('.local') ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host);

    if (isLocalHost) {
      setPublicPptxUrl(null);
      setPptxExactViewError(
        'Exact PPT mode needs a public URL. On localhost/private network, use Annotate mode.'
      );
      if (pptxViewMode === 'exact') setPptxViewMode('annotate');
      return;
    }

    setPublicPptxUrl(new URL(document.pptxUrl, window.location.origin).toString());
    setPptxExactViewError('');
  }, [document?.pptxUrl, isPptxMode, pptxViewMode]);

  const docLikeAnnotations = useMemo(
    () => annotations.filter((a) => a.editorKind === 'docx'),
    [annotations]
  );
  const pptxAnnotations = useMemo(
    () => annotations.filter((a) => a.editorKind === 'pptx'),
    [annotations]
  );
  const getPptAnnotationsForPage = useCallback(
    (pageNumber) => pptxAnnotations.filter((a) => a.pageNumber === pageNumber),
    [pptxAnnotations]
  );

  const handleZoomIn = () => setScale((s) => Math.min(s + 0.2, 3));
  const handleZoomOut = () => setScale((s) => Math.max(s - 0.2, 0.5));

  const handleAddCommentClick = useCallback(() => {
    if (!selection || !tooltipPosition) return;
    setPopoverData({
      selection,
      position: tooltipPosition,
    });
    setShowPopover(true);
  }, [selection, tooltipPosition]);

  const handlePopoverSubmit = useCallback(
    async (text) => {
      if (!popoverData?.selection) return;

      const { selectedText, pageNumber, rects, segments } = popoverData.selection;
      const resolvedSegments =
        Array.isArray(segments) && segments.length > 0 ? segments : [{ pageNumber, rects }];
      const color = ANNOTATION_COLOR_CYCLE[colorIndex % ANNOTATION_COLOR_CYCLE.length];

      let firstCreatedId = null;
      let createdCount = 0;
      let commentAttached = false;

      for (const segment of resolvedSegments) {
        if (!segment?.pageNumber || !Array.isArray(segment.rects) || segment.rects.length === 0)
          continue;

        const newAnnotation = await addAnnotation({
          id: uuidv4(),
          documentId,
          pageNumber: segment.pageNumber,
          selectedText,
          rects: segment.rects,
          color,
          author: username,
          ...(isDocxMode ? { editorKind: 'docx' } : {}),
          ...(isPptxMode ? { editorKind: 'pptx' } : {}),
        });

        if (!newAnnotation) continue;

        if (!commentAttached) {
          await addComment({
            annotationId: newAnnotation.id,
            author: username,
            text,
            authorColor: userColor,
          });
          commentAttached = true;
        }

        if (!firstCreatedId) firstCreatedId = newAnnotation.id;
        createdCount += 1;
      }

      if (createdCount > 0) {
        setColorIndex((c) => c + 1);
        if (firstCreatedId) setActiveAnnotationId(firstCreatedId);
        setSidebarOpen(true);
      }

      setShowPopover(false);
      setPopoverData(null);
      clearSelection();
    },
    [
      popoverData,
      colorIndex,
      documentId,
      username,
      userColor,
      isDocxMode,
      isPptxMode,
      addAnnotation,
      addComment,
      clearSelection,
    ]
  );

  const handlePopoverClose = useCallback(() => {
    setShowPopover(false);
    setPopoverData(null);
  }, []);

  const handleAnnotationClick = useCallback((annotation) => {
    setActiveAnnotationId(annotation.id);
    setSidebarOpen(true);
  }, []);

  const handleEditAnnotation = useCallback(
    async (annotation) => {
      const current = String(annotation.selectedText || annotation.text || '');
      const next = window.prompt('Edit annotation text', current);
      if (next == null) return;
      const updatedText = next.trim();
      if (!updatedText || updatedText === current) return;
      const updatedAnnotation = await updateAnnotation({
        id: annotation.id,
        selectedText: updatedText,
        text: updatedText,
      });
      if (updatedAnnotation) {
        const thread = getCommentsForAnnotation(annotation.id);
        if (Array.isArray(thread) && thread.length > 0) {
          const root = thread[0];
          await updateComment({ id: root.id, text: updatedText });
        }
      }
    },
    [getCommentsForAnnotation, updateAnnotation, updateComment]
  );

  const handleExportAppendixPdf = useCallback(async () => {
    if (
      !document?.id ||
      exportingAppendix ||
      exportingPptxComments ||
      exportingDocxComments ||
      exportingPdfComments
      || exportingPdfGutterComments
    )
      return;
    setExportingAppendix(true);
    setSubmitError('');

    try {
      if (isPptxMode) {
        const res = await fetch('/api/export-pptx-appendix', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ documentId: document.id }),
        });
        const payload = await res.json();
        if (!res.ok) {
          throw new Error(payload.message || payload.error || 'Failed to export PPTX with comments');
        }
        const fileResponse = await fetch(payload.reviewedUrl);
        if (!fileResponse.ok) {
          throw new Error('Exported PPTX could not be downloaded');
        }
        const fileBlob = await fileResponse.blob();
        const reviewedFilename = payload.reviewedUrl.split('/').pop() || 'review-comments.pptx';
        const objectUrl = window.URL.createObjectURL(fileBlob);
        const downloadLink = window.document.createElement('a');
        downloadLink.href = objectUrl;
        downloadLink.download = reviewedFilename;
        window.document.body.appendChild(downloadLink);
        downloadLink.click();
        downloadLink.remove();
        window.URL.revokeObjectURL(objectUrl);
      } else if (isDocxMode) {
        const res = await fetch('/api/export-docx-appendix', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ documentId: document.id }),
        });
        const payload = await res.json();
        if (!res.ok) {
          throw new Error(payload.message || payload.error || 'Failed to export DOCX with comments');
        }
        const fileResponse = await fetch(payload.reviewedUrl);
        if (!fileResponse.ok) {
          throw new Error('Exported DOCX could not be downloaded');
        }
        const fileBlob = await fileResponse.blob();
        const reviewedFilename = payload.reviewedUrl.split('/').pop() || 'review-comments.docx';
        const objectUrl = window.URL.createObjectURL(fileBlob);
        const downloadLink = window.document.createElement('a');
        downloadLink.href = objectUrl;
        downloadLink.download = reviewedFilename;
        window.document.body.appendChild(downloadLink);
        downloadLink.click();
        downloadLink.remove();
        window.URL.revokeObjectURL(objectUrl);
      } else {
        const res = await fetch('/api/export3', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ documentId: document.id }),
        });
        const payload = await res.json();
        if (!res.ok) {
          throw new Error(payload.error || 'Failed to export appendix PDF');
        }

        const fileResponse = await fetch(payload.reviewedUrl);
        if (!fileResponse.ok) {
          throw new Error('Appendix PDF could not be downloaded');
        }

        const fileBlob = await fileResponse.blob();
        const reviewedFilename = payload.reviewedUrl.split('/').pop() || 'appendix-comments.pdf';
        const objectUrl = window.URL.createObjectURL(fileBlob);
        const downloadLink = window.document.createElement('a');
        downloadLink.href = objectUrl;
        downloadLink.download = reviewedFilename;
        window.document.body.appendChild(downloadLink);
        downloadLink.click();
        downloadLink.remove();
        window.URL.revokeObjectURL(objectUrl);
      }
    } catch (error) {
      setSubmitError(error.message);
    } finally {
      setExportingAppendix(false);
    }
  }, [
    document,
    exportingAppendix,
    exportingPptxComments,
    exportingDocxComments,
    exportingPdfComments,
    exportingPdfGutterComments,
    isDocxMode,
    isPptxMode,
  ]);

  const handleExportPptxComments = useCallback(async () => {
    if (
      !document?.id ||
      exportingAppendix ||
      exportingPptxComments ||
      exportingDocxComments ||
      exportingPdfComments ||
      !isPptxMode
    )
      return;
    setExportingPptxComments(true);
    setSubmitError('');

    try {
      const res = await fetch('/api/export-pptx-comments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ documentId: document.id }),
      });
      const payload = await res.json();
      if (!res.ok) {
        throw new Error(payload.message || payload.error || 'Failed to export PPTX comments');
      }
      const fileResponse = await fetch(payload.reviewedUrl);
      if (!fileResponse.ok) {
        throw new Error('Exported PPTX could not be downloaded');
      }
      const fileBlob = await fileResponse.blob();
      const reviewedFilename = payload.reviewedUrl.split('/').pop() || 'review-comments.pptx';
      const objectUrl = window.URL.createObjectURL(fileBlob);
      const downloadLink = window.document.createElement('a');
      downloadLink.href = objectUrl;
      downloadLink.download = reviewedFilename;
      window.document.body.appendChild(downloadLink);
      downloadLink.click();
      downloadLink.remove();
      window.URL.revokeObjectURL(objectUrl);
    } catch (error) {
      setSubmitError(error.message);
    } finally {
      setExportingPptxComments(false);
    }
  }, [
    document,
    exportingAppendix,
    exportingPptxComments,
    exportingDocxComments,
    exportingPdfComments,
    isPptxMode,
  ]);

  const handleExportDocxComments = useCallback(async () => {
    if (
      !document?.id ||
      exportingAppendix ||
      exportingDocxComments ||
      exportingPdfComments ||
      !isDocxMode
    )
      return;
    setExportingDocxComments(true);
    setSubmitError('');

    try {
      const res = await fetch('/api/export-docx-comments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ documentId: document.id }),
      });
      const payload = await res.json();
      if (!res.ok) {
        throw new Error(payload.message || payload.error || 'Failed to export DOCX comments');
      }
      const fileResponse = await fetch(payload.reviewedUrl);
      if (!fileResponse.ok) {
        throw new Error('Exported DOCX could not be downloaded');
      }
      const fileBlob = await fileResponse.blob();
      const reviewedFilename = payload.reviewedUrl.split('/').pop() || 'review-comments.docx';
      const objectUrl = window.URL.createObjectURL(fileBlob);
      const downloadLink = window.document.createElement('a');
      downloadLink.href = objectUrl;
      downloadLink.download = reviewedFilename;
      window.document.body.appendChild(downloadLink);
      downloadLink.click();
      downloadLink.remove();
      window.URL.revokeObjectURL(objectUrl);
    } catch (error) {
      setSubmitError(error.message);
    } finally {
      setExportingDocxComments(false);
    }
  }, [document, exportingAppendix, exportingDocxComments, exportingPdfComments, isDocxMode]);

  const handleExportPdfComments = useCallback(async () => {
    if (
      !document?.id ||
      exportingAppendix ||
      exportingPdfComments ||
      exportingPdfGutterComments ||
      isDocxMode ||
      isPptxMode
    )
      return;
    setExportingPdfComments(true);
    setSubmitError('');

    try {
      const res = await fetch('/api/export-pdf-comments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ documentId: document.id }),
      });
      const payload = await res.json();
      if (!res.ok) {
        throw new Error(payload.message || payload.error || 'Failed to export PDF comments');
      }
      const fileResponse = await fetch(payload.reviewedUrl);
      if (!fileResponse.ok) {
        throw new Error('Exported PDF could not be downloaded');
      }
      const fileBlob = await fileResponse.blob();
      const reviewedFilename = payload.reviewedUrl.split('/').pop() || 'review-comments.pdf';
      const objectUrl = window.URL.createObjectURL(fileBlob);
      const downloadLink = window.document.createElement('a');
      downloadLink.href = objectUrl;
      downloadLink.download = reviewedFilename;
      window.document.body.appendChild(downloadLink);
      downloadLink.click();
      downloadLink.remove();
      window.URL.revokeObjectURL(objectUrl);
    } catch (error) {
      setSubmitError(error.message);
    } finally {
      setExportingPdfComments(false);
    }
  }, [document, exportingAppendix, exportingPdfComments, exportingPdfGutterComments, isDocxMode, isPptxMode]);

  const handleExportPdfGutterComments = useCallback(async () => {
    if (
      !document?.id ||
      exportingAppendix ||
      exportingPdfComments ||
      exportingPdfGutterComments ||
      isDocxMode ||
      isPptxMode
    )
      return;

    setExportingPdfGutterComments(true);
    setSubmitError('');

    try {
      const res = await fetch('/api/export-pdf-gutter-comments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ documentId: document.id }),
      });
      const payload = await res.json();
      if (!res.ok) {
        throw new Error(payload.message || payload.error || 'Failed to export PDF gutter comments');
      }
      const fileResponse = await fetch(payload.reviewedUrl);
      if (!fileResponse.ok) {
        throw new Error('Exported PDF could not be downloaded');
      }
      const fileBlob = await fileResponse.blob();
      const reviewedFilename = payload.reviewedUrl.split('/').pop() || 'review-comments.pdf';
      const objectUrl = window.URL.createObjectURL(fileBlob);
      const downloadLink = window.document.createElement('a');
      downloadLink.href = objectUrl;
      downloadLink.download = reviewedFilename;
      window.document.body.appendChild(downloadLink);
      downloadLink.click();
      downloadLink.remove();
      window.URL.revokeObjectURL(objectUrl);
    } catch (error) {
      setSubmitError(error.message);
    } finally {
      setExportingPdfGutterComments(false);
    }
  }, [
    document,
    exportingAppendix,
    exportingPdfComments,
    exportingPdfGutterComments,
    isDocxMode,
    isPptxMode,
  ]);

  const handleSidebarAnnotationClick = useCallback(
    (annotation) => {
      setActiveAnnotationId(annotation.id);
      if (annotation.editorKind === 'docx') {
        docxViewerRef.current?.scrollToAnnotation(annotation);
        return;
      }
      const pageEl = window.document.querySelector(
        `[data-page-number="${annotation.pageNumber}"]`
      );
      if (pageEl) {
        pageEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    },
    []
  );

  if (!isReady) return null;

  if (docLoading) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh' }}>
        <div className="pdf-loading">
          <div className="loading-spinner" />
          <p>Loading document...</p>
        </div>
      </div>
    );
  }

  if (!document) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh' }}>
        <p style={{ color: 'var(--text-secondary)' }}>Document not found</p>
      </div>
    );
  }

  return (
    <>
      {needsUsername && <UsernameModal onSubmit={setUsername} />}

      <div className="viewer-layout">
        <div className="viewer-toolbar">
          <div className="toolbar-left">
            <button
              className="toolbar-back-btn"
              onClick={() => router.push('/')}
              id="back-btn"
            >
              <ArrowLeft size={16} />
              Back
            </button>
            <span className="toolbar-title">{document.name}</span>
            {(isDocxMode || isPptxMode) && (
              <span
                style={{
                  marginLeft: 10,
                  fontSize: '0.75rem',
                  color: 'var(--text-muted)',
                  border: '1px solid var(--border-primary)',
                  padding: '2px 8px',
                  borderRadius: 6,
                }}
              >
                {isDocxMode ? 'DOCX' : 'PPTX'}
              </span>
            )}
          </div>

          {!isDocxMode && !isPptxExactMode && (
            <div className="toolbar-center">
              <button
                className="toolbar-btn"
                onClick={handleZoomOut}
                disabled={scale <= 0.5}
                title="Zoom Out"
                id="zoom-out-btn"
              >
                <ZoomOut size={18} />
              </button>
              <span className="toolbar-zoom-info">{Math.round(scale * 100)}%</span>
              <button
                className="toolbar-btn"
                onClick={handleZoomIn}
                disabled={scale >= 3}
                title="Zoom In"
                id="zoom-in-btn"
              >
                <ZoomIn size={18} />
              </button>
            </div>
          )}

          {(isDocxMode || isPptxExactMode) && <div className="toolbar-center" />}

          <div className="toolbar-right">
            {isPptxMode ? (
              <>
                <button
                  className="toolbar-action-btn toolbar-action-btn--secondary"
                  onClick={handleExportAppendixPdf}
                  disabled={exportingAppendix || exportingPptxComments}
                  title="Export — download PPTX with review/comment slides appended at the end"
                  id="export-appendix-btn"
                >
                  <ScrollText size={16} />
                  {exportingAppendix ? 'Exporting…' : 'Export'}
                </button>
                <button
                  className="toolbar-action-btn toolbar-action-btn--secondary"
                  onClick={handleExportPptxComments}
                  disabled={exportingAppendix || exportingPptxComments}
                  title="Export 2 — download PPTX with native PowerPoint comments"
                  id="export-2-btn"
                >
                  <ScrollText size={16} />
                  {exportingPptxComments ? 'Exporting…' : 'Export 2'}
                </button>
              </>
            ) : isDocxMode ? (
              <>
                <button
                  className="toolbar-action-btn toolbar-action-btn--secondary"
                  onClick={handleExportAppendixPdf}
                  disabled={exportingAppendix || exportingDocxComments}
                  title="Export — download DOCX with a review comments appendix at the end"
                  id="export-appendix-btn"
                >
                  <ScrollText size={16} />
                  {exportingAppendix ? 'Exporting…' : 'Export'}
                </button>
                <button
                  className="toolbar-action-btn toolbar-action-btn--secondary"
                  onClick={handleExportDocxComments}
                  disabled={exportingAppendix || exportingDocxComments}
                  title="Export 2 — download DOCX with native Word comments (no appendix section)"
                  id="export-2-btn"
                >
                  <ScrollText size={16} />
                  {exportingDocxComments ? 'Exporting…' : 'Export 2'}
                </button>
              </>
            ) : (
              <>
                <button
                  className="toolbar-action-btn toolbar-action-btn--secondary"
                  onClick={handleExportAppendixPdf}
                  disabled={exportingAppendix || exportingPdfComments || exportingPdfGutterComments}
                  title="Export 3 — comments on last page; link jumps to highlight"
                  id="export-appendix-btn"
                >
                  <ScrollText size={16} />
                  {exportingAppendix ? 'Exporting…' : 'Export 3'}
                </button>
                <button
                  className="toolbar-action-btn toolbar-action-btn--secondary"
                  onClick={handleExportPdfComments}
                  disabled={exportingAppendix || exportingPdfComments || exportingPdfGutterComments}
                  title="Export 2 — download PDF with embedded comment annotations (no appendix page)"
                  id="export-2-btn"
                >
                  <ScrollText size={16} />
                  {exportingPdfComments ? 'Exporting…' : 'Export 2'}
                </button>
                <button
                  className="toolbar-action-btn toolbar-action-btn--secondary"
                  onClick={handleExportPdfGutterComments}
                  disabled={exportingAppendix || exportingPdfComments || exportingPdfGutterComments}
                  title="Export 4 — comments rendered in the document gutter (side callouts)"
                  id="export-4-btn"
                >
                  <ScrollText size={16} />
                  {exportingPdfGutterComments ? 'Exporting…' : 'Export 4'}
                </button>
              </>
            )}
            {isPptxMode && PPTX_EXACT_MODE_ENABLED && (
              <>
                <button
                  className={`toolbar-action-btn ${pptxViewMode === 'annotate' ? '' : 'toolbar-action-btn--secondary'}`}
                  onClick={() => setPptxViewMode('annotate')}
                  title="Annotate mode"
                >
                  Annotate
                </button>
                <button
                  className={`toolbar-action-btn ${pptxViewMode === 'exact' ? '' : 'toolbar-action-btn--secondary'}`}
                  onClick={() => setPptxViewMode('exact')}
                  title="Microsoft-accurate view"
                  disabled={!publicPptxUrl}
                >
                  Exact
                </button>
              </>
            )}
            {username && (
              <div className="toolbar-user">
                <div
                  className="toolbar-user-dot"
                  style={{ background: userColor }}
                />
                {username}
              </div>
            )}
            <button
              className="toolbar-action-btn toolbar-action-btn--secondary"
              onClick={handleAddCommentClick}
              disabled={!selection || isPptxExactMode}
              title={
                isPptxExactMode
                  ? 'Commenting is unavailable in Exact PPT mode'
                  : selection
                    ? 'Add comment for selected text'
                    : 'Select text in the document to add a comment'
              }
              id="toolbar-add-comment-btn"
            >
              <MessageCirclePlus size={16} />
              Add Comment
            </button>
            <button
              className={`toggle-sidebar-btn ${sidebarOpen ? 'active' : ''}`}
              onClick={() => setSidebarOpen(!sidebarOpen)}
              title="Toggle Comments"
              id="toggle-sidebar-btn"
              aria-label="Toggle comments sidebar"
            >
              <span className="hamburger-icon" aria-hidden="true">
                <span />
                <span />
                <span />
              </span>
            </button>
          </div>
        </div>

        <div className={`pdf-viewer-container ${sidebarOpen ? 'sidebar-open' : ''}`}>
          {submitError && (
            <div
              style={{
                color: 'var(--accent-danger)',
                margin: '8px 12px',
                fontSize: '0.85rem',
              }}
            >
              {submitError}
            </div>
          )}
          {isDocxMode ? (
            <DocxViewer
              ref={docxViewerRef}
              docxUrl={document.docxUrl}
              onMouseUp={handleMouseUp}
              onReady={(err) => {
                if (err) setSubmitError(String(err.message || err));
                else setSubmitError('');
              }}
              annotations={docLikeAnnotations}
              activeAnnotationId={activeAnnotationId}
              onAnnotationClick={handleAnnotationClick}
            />
          ) : isPptxMode && isPptxExactMode ? (
            publicPptxUrl ? (
              <PptOfficeViewer fileUrl={publicPptxUrl} />
            ) : (
              <div
                style={{
                  color: 'var(--text-secondary)',
                  padding: 24,
                  fontSize: '0.95rem',
                }}
              >
                {pptxExactViewError || 'Exact PPT mode is unavailable for this environment.'}
              </div>
            )
          ) : isPptxMode ? (
            <PDFViewer
              fileUrl={document.url}
              scale={scale}
              getAnnotationsForPage={getAnnotationsForPage}
              activeAnnotationId={activeAnnotationId}
              onAnnotationClick={handleAnnotationClick}
              onMouseUp={handleMouseUp}
            />
          ) : (
            <PDFViewer
              fileUrl={document.url}
              scale={scale}
              getAnnotationsForPage={getAnnotationsForPage}
              activeAnnotationId={activeAnnotationId}
              onAnnotationClick={handleAnnotationClick}
              onMouseUp={handleMouseUp}
            />
          )}
        </div>

        {selection && tooltipPosition && !showPopover && (
          <div
            className="selection-tooltip"
            style={{ left: tooltipPosition.x, top: tooltipPosition.y }}
          >
            <button
              className="selection-tooltip-btn"
              onClick={handleAddCommentClick}
              id="add-comment-btn"
            >
              <MessageCirclePlus size={16} />
              Add Comment
            </button>
          </div>
        )}

        {showPopover && popoverData && (
          <CommentPopover
            position={popoverData.position}
            selectedText={popoverData.selection.selectedText}
            onSubmit={handlePopoverSubmit}
            onClose={handlePopoverClose}
            username={username}
            userColor={userColor}
          />
        )}

        <CommentSidebar
          isOpen={sidebarOpen}
          annotations={annotations}
          activeAnnotationId={activeAnnotationId}
          onAnnotationClick={handleSidebarAnnotationClick}
          getCommentsForAnnotation={getCommentsForAnnotation}
          getCommentCount={getCommentCount}
          onAddComment={addComment}
          onUpdateComment={updateComment}
          onUpdateAnnotation={handleEditAnnotation}
          username={username}
          userColor={userColor}
          documentKind={isDocxMode ? 'docx' : isPptxMode ? 'pptx' : 'pdf'}
        />
      </div>
    </>
  );
}
