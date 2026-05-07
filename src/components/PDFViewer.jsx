'use client';

import { useState, useCallback, useRef } from 'react';
import { Document, Page, pdfjs } from 'react-pdf';
import 'react-pdf/dist/Page/TextLayer.css';
import 'react-pdf/dist/Page/AnnotationLayer.css';
import AnnotationLayer from './AnnotationLayer';

// Same-origin worker — avoids CDN blocks on hosted envs (e.g. Render)
pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';

export default function PDFViewer({
  fileUrl,
  scale,
  getAnnotationsForPage,
  activeAnnotationId,
  onAnnotationClick,
  onMouseUp,
}) {
  const [numPages, setNumPages] = useState(null);
  const [loading, setLoading] = useState(true);
  const containerRef = useRef(null);

  const onDocumentLoadSuccess = useCallback(({ numPages: total }) => {
    setNumPages(total);
    setLoading(false);
  }, []);

  const onDocumentLoadError = useCallback((error) => {
    console.error('PDF load error:', error);
    setLoading(false);
  }, []);

  return (
    <div className="pdf-document" ref={containerRef}>
      <Document
        file={fileUrl}
        onLoadSuccess={onDocumentLoadSuccess}
        onLoadError={onDocumentLoadError}
        loading={
          <div className="pdf-loading">
            <div className="loading-spinner" />
            <p>Loading PDF...</p>
          </div>
        }
      >
        {numPages &&
          Array.from({ length: numPages }, (_, index) => {
            const pageNumber = index + 1;
            const pageAnnotations = getAnnotationsForPage
              ? getAnnotationsForPage(pageNumber)
              : [];

            return (
              <div
                key={`page-${pageNumber}`}
                className="pdf-page-wrapper"
                data-page-number={pageNumber}
                onMouseUp={onMouseUp}
              >
                <Page
                  pageNumber={pageNumber}
                  scale={scale}
                  renderTextLayer={true}
                  // Disable PDF.js HTML annotation overlay to preserve native visual fidelity
                  // for complex shapes/stamps and avoid distorted/empty annotation boxes.
                  renderAnnotationLayer={false}
                  loading={
                    <div style={{ width: 612 * scale, height: 792 * scale, background: '#f0f0f0' }} />
                  }
                />
                <AnnotationLayer
                  annotations={pageAnnotations}
                  activeAnnotationId={activeAnnotationId}
                  onAnnotationClick={onAnnotationClick}
                />
              </div>
            );
          })}
      </Document>

      {loading && (
        <div className="pdf-loading">
          <div className="loading-spinner" />
          <p>Loading document...</p>
        </div>
      )}
    </div>
  );
}

export function getPDFPageCount() {
  return null; // Managed internally
}
