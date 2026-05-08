'use client';

import { useEffect, useState } from 'react';
import { MessageSquare, ChevronDown, ChevronUp } from 'lucide-react';
import CommentThread from './CommentThread';

const ANNOTATION_COLORS = {
  yellow: 'var(--annotation-yellow)',
  blue: 'var(--annotation-blue)',
  green: 'var(--annotation-green)',
  pink: 'var(--annotation-pink)',
  purple: 'var(--annotation-purple)',
  orange: 'var(--annotation-orange)',
};

const ANNOTATION_DOT_COLORS = {
  yellow: '#facc15',
  blue: '#3b82f6',
  green: '#10b981',
  pink: '#ec4899',
  purple: '#8b5cf6',
  orange: '#f97316',
};

export default function CommentSidebar({
  isOpen,
  annotations,
  activeAnnotationId,
  onAnnotationClick,
  getCommentsForAnnotation,
  getCommentCount,
  onAddComment,
  onUpdateComment,
  onUpdateAnnotation,
  username,
  userColor,
  documentKind = 'pdf',
}) {
  const [expandedId, setExpandedId] = useState(null);

  useEffect(() => {
    if (!activeAnnotationId || !isOpen) return;
    // Keep clicked highlights and sidebar cards in sync.
    setExpandedId(activeAnnotationId);
    const card = window.document.getElementById(`annotation-card-${activeAnnotationId}`);
    if (card) {
      card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [activeAnnotationId, isOpen]);

  const handleCardClick = (annotation) => {
    setExpandedId(expandedId === annotation.id ? null : annotation.id);
    onAnnotationClick(annotation);
  };

  const sortedAnnotations = [...annotations].sort((a, b) => {
    if (a.pageNumber !== b.pageNumber) return a.pageNumber - b.pageNumber;
    return new Date(a.createdAt) - new Date(b.createdAt);
  });

  return (
    <div className={`comment-sidebar ${isOpen ? 'open' : ''}`}>
      <div className="sidebar-header">
        <h2>
          Comments
          {annotations.length > 0 && (
            <span className="sidebar-badge">{annotations.length}</span>
          )}
        </h2>
      </div>

      <div className="sidebar-content">
        {annotations.length === 0 ? (
          <div className="sidebar-empty">
            <MessageSquare className="sidebar-empty-icon" />
            <p>No annotations yet</p>
            <p style={{ fontSize: '0.8rem', marginTop: '8px', color: 'var(--text-muted)' }}>
              {documentKind === 'docx'
                ? 'Select text in the document, click Add comment, then Export to append threads at the end'
                : documentKind === 'pptx'
                  ? 'Select text on a slide and click Add comment'
                : 'Select text in the PDF to add annotations and comments'}
            </p>
          </div>
        ) : (
          sortedAnnotations.map((annotation) => {
            const comments = getCommentsForAnnotation(annotation.id);
            const commentCount = getCommentCount(annotation.id);
            const isExpanded = expandedId === annotation.id;
            const isActive = activeAnnotationId === annotation.id;
            const color = annotation.color || 'yellow';

            return (
              <div
                key={annotation.id}
                className={`annotation-card ${isActive ? 'active' : ''}`}
                id={`annotation-card-${annotation.id}`}
              >
                <div
                  className="annotation-card-header"
                  onClick={() => handleCardClick(annotation)}
                >
                  <div
                    className="annotation-color-dot"
                    style={{ background: ANNOTATION_DOT_COLORS[color] || '#facc15' }}
                  />
                  <div className="annotation-card-info">
                    <div className="annotation-selected-text">
                      &ldquo;{annotation.selectedText}&rdquo;
                    </div>
                    <div className="annotation-page-badge">
                      {documentKind === 'docx' ? (
                        <>Selection · by {annotation.author}</>
                      ) : (
                        <>
                          Page {annotation.pageNumber} · by {annotation.author}
                        </>
                      )}
                    </div>
                    {onUpdateAnnotation && (
                      <button
                        className="comment-inline-btn"
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onUpdateAnnotation(annotation);
                        }}
                        style={{ marginLeft: 0, marginTop: 4 }}
                      >
                        Edit Annotation
                      </button>
                    )}
                  </div>
                  <div className="annotation-comment-count">
                    <MessageSquare size={14} />
                    {commentCount}
                    {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                  </div>
                </div>

                {isExpanded && (
                  <CommentThread
                    comments={comments}
                    onAddComment={(text) =>
                      onAddComment({
                        annotationId: annotation.id,
                        author: username,
                        text,
                        authorColor: userColor,
                      })
                    }
                    onUpdateComment={onUpdateComment}
                    username={username}
                    userColor={userColor}
                  />
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
