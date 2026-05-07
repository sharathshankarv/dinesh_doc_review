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
    // Keep native-imported PDF annotations in sidebar/workflow, but do not
    // draw synthetic highlight boxes over the rendered PDF appearance.
    const overlayAnnotations = annotations.filter(
      (annotation) =>
        annotation?.source !== 'native' &&
        Array.isArray(annotation?.rects) &&
        annotation.rects.length > 0
    );

    return overlayAnnotations.map((annotation) => {
      const color = ANNOTATION_COLORS[annotation.color] || ANNOTATION_COLORS.yellow;
      const isActive = activeAnnotationId === annotation.id;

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
