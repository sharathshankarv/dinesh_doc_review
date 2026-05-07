'use client';

import { useMemo } from 'react';

const ANNOTATION_COLORS = {
  yellow: 'rgba(250, 204, 21, 0.35)',
  blue: 'rgba(59, 130, 246, 0.35)',
  green: 'rgba(16, 185, 129, 0.35)',
  pink: 'rgba(236, 72, 153, 0.35)',
  purple: 'rgba(139, 92, 246, 0.35)',
  orange: 'rgba(249, 115, 22, 0.35)',
};

export default function AnnotationLayer({
  annotations,
  activeAnnotationId,
  onAnnotationClick,
}) {
  const highlightElements = useMemo(() => {
    return annotations.map((annotation) => {
      const color = ANNOTATION_COLORS[annotation.color] || ANNOTATION_COLORS.yellow;
      const isActive = activeAnnotationId === annotation.id;
      const hasRects = Array.isArray(annotation?.rects) && annotation.rects.length > 0;
      if (!hasRects) return null;

      // For native-imported annotations, render a compact marker instead of
      // a large translucent box to preserve original document appearance.
      if (annotation?.source === 'native') {
        const rect = annotation.rects[0];
        return (
          <button
            key={`${annotation.id}-marker`}
            type="button"
            className={`annotation-marker-native ${isActive ? 'active' : ''}`}
            style={{
              left: `${rect.x + rect.width}%`,
              top: `${rect.y}%`,
            }}
            onClick={(e) => {
              e.stopPropagation();
              onAnnotationClick(annotation);
            }}
            title={`${annotation.author || 'Unknown'}: ${(annotation.text || annotation.selectedText || '').slice(0, 80)}`}
          >
            C
          </button>
        );
      }

      return annotation.rects.map((rect, i) => (
        <div
          key={`${annotation.id}-${i}`}
          className={`annotation-highlight ${isActive ? 'active' : ''}`}
          style={{
            left: `${rect.x}%`,
            top: `${rect.y}%`,
            width: `${rect.width}%`,
            height: `${rect.height}%`,
            backgroundColor: color,
          }}
          onClick={(e) => {
            e.stopPropagation();
            onAnnotationClick(annotation);
          }}
          title={`"${annotation.selectedText.slice(0, 50)}..." - ${annotation.author}`}
        />
      ));
    });
  }, [annotations, activeAnnotationId, onAnnotationClick]);

  return <div className="annotation-layer">{highlightElements}</div>;
}
