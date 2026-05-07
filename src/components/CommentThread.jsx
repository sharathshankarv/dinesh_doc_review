'use client';

import { useState } from 'react';

function formatTime(dateString) {
  const date = new Date(dateString);
  const now = new Date();
  const diffMs = now - date;
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMs / 3600000);
  const diffDays = Math.floor(diffMs / 86400000);

  if (diffMins < 1) return 'just now';
  if (diffMins < 60) return `${diffMins}m ago`;
  if (diffHours < 24) return `${diffHours}h ago`;
  if (diffDays < 7) return `${diffDays}d ago`;
  return date.toLocaleDateString();
}

export default function CommentThread({
  comments,
  onAddComment,
  onUpdateComment,
  username,
  userColor,
}) {
  const [text, setText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [editText, setEditText] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const handleSubmit = async () => {
    if (!text.trim() || submitting) return;
    setSubmitting(true);
    await onAddComment(text.trim());
    setSubmitting(false);
    setText('');
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const startEdit = (comment) => {
    setEditingId(comment.id);
    setEditText(comment.text || '');
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditText('');
  };

  const submitEdit = async () => {
    if (!editingId || !editText.trim() || savingEdit || !onUpdateComment) return;
    setSavingEdit(true);
    await onUpdateComment({ id: editingId, text: editText.trim() });
    setSavingEdit(false);
    cancelEdit();
  };

  return (
    <div className="comment-thread">
      {comments.map((comment) => (
        <div key={comment.id} className="comment-item">
          <div className="comment-item-header">
            <div
              className="comment-author-avatar"
              style={{ background: comment.authorColor || '#6366f1' }}
            >
              {comment.author?.charAt(0) || '?'}
            </div>
            <span className="comment-author-name">{comment.author}</span>
            <span className="comment-timestamp">{formatTime(comment.createdAt)}</span>
          </div>
          {editingId === comment.id ? (
            <div className="comment-edit-wrap">
              <textarea
                className="comment-input comment-edit-input"
                value={editText}
                onChange={(e) => setEditText(e.target.value)}
                rows={2}
              />
              <div className="comment-edit-actions">
                <button className="comment-inline-btn" onClick={cancelEdit} type="button">
                  Cancel
                </button>
                <button
                  className="comment-inline-btn comment-inline-btn-primary"
                  onClick={submitEdit}
                  disabled={!editText.trim() || savingEdit}
                  type="button"
                >
                  {savingEdit ? 'Saving...' : 'Save'}
                </button>
              </div>
            </div>
          ) : (
            <>
              <p className="comment-text">{comment.text}</p>
              {onUpdateComment && comment.author === username && (
                <button
                  className="comment-inline-btn"
                  onClick={() => startEdit(comment)}
                  type="button"
                >
                  Edit
                </button>
              )}
            </>
          )}
        </div>
      ))}

      <div className="comment-input-wrapper">
        <div
          className="comment-author-avatar"
          style={{ background: userColor }}
        >
          {username?.charAt(0) || '?'}
        </div>
        <textarea
          className="comment-input"
          placeholder="Reply..."
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={handleKeyDown}
          rows={1}
        />
        <button
          className="comment-submit-btn comment-submit-btn-text"
          onClick={handleSubmit}
          disabled={!text.trim() || submitting}
        >
          {submitting ? 'Sending...' : 'Reply'}
        </button>
      </div>
    </div>
  );
}
