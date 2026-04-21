'use client';

import { useEffect, useImperativeHandle, useRef, forwardRef } from 'react';
import { renderAsync } from 'docx-preview';
import AnnotationLayer from './AnnotationLayer';

function scrollToSelectedText(container, selectedText) {
  const q = selectedText?.trim().slice(0, 500);
  if (!q || !container) return;
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  let n;
  while ((n = walker.nextNode())) {
    const idx = n.textContent.indexOf(q);
    if (idx !== -1) {
      const r = document.createRange();
      r.setStart(n, idx);
      r.setEnd(n, idx + q.length);
      r.getBoundingClientRect();
      (n.parentElement || n).scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
  }
}

const DocxViewer = forwardRef(function DocxViewer(
  { docxUrl, onMouseUp, onReady, annotations, activeAnnotationId, onAnnotationClick },
  ref
) {
  const scrollRef = useRef(null);
  const innerRef = useRef(null);
  const hostRef = useRef(null);
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;

  useImperativeHandle(
    ref,
    () => ({
      scrollToAnnotation(annotation) {
        const host = hostRef.current;
        if (!host || !annotation?.selectedText) return;
        scrollToSelectedText(host, annotation.selectedText);
      },
    }),
    []
  );

  useEffect(() => {
    let cancelled = false;
    const host = hostRef.current;
    if (!host) return undefined;

    host.innerHTML = '';

    async function load() {
      try {
        const res = await fetch(docxUrl);
        if (!res.ok) throw new Error('Failed to load DOCX');
        const blob = await res.blob();
        if (cancelled) return;
        await renderAsync(blob, host, undefined, {
          className: 'docx-preview-doc',
          inWrapper: true,
          breakPages: true,
          renderHeaders: true,
          renderFooters: true,
          renderFootnotes: true,
          renderEndnotes: true,
        });
        if (!cancelled) onReadyRef.current?.();
      } catch (e) {
        if (!cancelled) onReadyRef.current?.(e);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [docxUrl]);

  return (
    <div
      ref={scrollRef}
      className="docx-preview-scroll"
      onMouseUp={onMouseUp}
      style={{
        flex: 1,
        minHeight: 0,
        overflow: 'auto',
        background: 'var(--bg-secondary)',
        padding: '12px 16px',
      }}
    >
      <div ref={innerRef} className="docx-preview-inner" data-page-number="1">
        <div ref={hostRef} className="docx-preview-host" />
        <AnnotationLayer
          annotations={annotations}
          activeAnnotationId={activeAnnotationId}
          onAnnotationClick={onAnnotationClick}
        />
      </div>
    </div>
  );
});

export default DocxViewer;
