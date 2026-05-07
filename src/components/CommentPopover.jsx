'use client';

import { useState } from 'react';
import { X } from 'lucide-react';

export default function CommentPopover({
  position,
  selectedText,
  onSubmit,
  onClose,
  username,
  userColor,
}) {
  const [text, setText] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async () => {
    if (!text.trim() || submitting) return;
    setSubmitting(true);
    await onSubmit(text.trim());
    setSubmitting(false);
    setText('');
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
    if (e.key === 'Escape') {
      onClose();
    }
  };

  // Keep popover within viewport
  const style = {
    left: Math.min(position.x, window.innerWidth - 500),
    top: Math.min(position.y, window.innerHeight - 320),
  };

  return (
    <div className="comment-popover" style={style} onClick={(e) => e.stopPropagation()}>
      <div className="popover-header">
        <h4>Add Comment</h4>
        <button className="popover-close" onClick={onClose} id="popover-close-btn">
          <X size={16} />
        </button>
      </div>

      {selectedText && (
        <div className="popover-selected-text">
          &ldquo;{selectedText.length > 150 ? selectedText.slice(0, 150) + '...' : selectedText}&rdquo;
        </div>
      )}

      <div className="popover-body">
        <div className="comment-input-wrapper">
          <div
            className="comment-author-avatar"
            style={{ background: userColor, width: 32, height: 32, fontSize: '0.75rem' }}
          >
            {username?.charAt(0) || '?'}
          </div>
          <textarea
            className="comment-input"
            placeholder="Write a comment..."
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={handleKeyDown}
            autoFocus
            rows={2}
            id="comment-input"
          />
          <button
            className="comment-submit-btn comment-submit-btn-text"
            onClick={handleSubmit}
            disabled={!text.trim() || submitting}
            id="comment-submit-btn"
          >
            {submitting ? 'Saving...' : 'Add'}
          </button>
        </div>
      </div>
    </div>
  );
}
