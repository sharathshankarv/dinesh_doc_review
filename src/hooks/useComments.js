'use client';

import { useState, useEffect, useCallback, useRef } from 'react';

export function useComments(documentId) {
  const [comments, setComments] = useState([]);
  const [loading, setLoading] = useState(true);
  const intervalRef = useRef(null);

  const fetchComments = useCallback(async () => {
    if (!documentId) return;
    try {
      const res = await fetch(`/api/comments?documentId=${documentId}`);
      if (res.ok) {
        const data = await res.json();
        setComments(data);
      }
    } catch (err) {
      console.error('Failed to fetch comments:', err);
    } finally {
      setLoading(false);
    }
  }, [documentId]);

  // Initial fetch
  useEffect(() => {
    fetchComments();
  }, [fetchComments]);

  // Poll every 3 seconds
  useEffect(() => {
    if (!documentId) return;
    intervalRef.current = setInterval(fetchComments, 3000);
    return () => clearInterval(intervalRef.current);
  }, [documentId, fetchComments]);

  const addComment = useCallback(
    async ({ annotationId, author, text, authorColor }) => {
      try {
        const res = await fetch('/api/comments', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            annotationId,
            documentId,
            author,
            text,
            authorColor,
          }),
        });
        if (res.ok) {
          const newComment = await res.json();
          setComments((prev) => [...prev, newComment]);
          return newComment;
        }
      } catch (err) {
        console.error('Failed to add comment:', err);
      }
      return null;
    },
    [documentId]
  );

  const updateComment = useCallback(async ({ id, text }) => {
    try {
      const res = await fetch('/api/comments', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, text }),
      });
      if (res.ok) {
        const updated = await res.json();
        setComments((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
        return updated;
      }
    } catch (err) {
      console.error('Failed to update comment:', err);
    }
    return null;
  }, []);

  const getCommentsForAnnotation = useCallback(
    (annotationId) => {
      return comments
        .filter((c) => c.annotationId === annotationId)
        .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
    },
    [comments]
  );

  const getCommentCount = useCallback(
    (annotationId) => {
      return comments.filter((c) => c.annotationId === annotationId).length;
    },
    [comments]
  );

  return {
    comments,
    loading,
    addComment,
    updateComment,
    getCommentsForAnnotation,
    getCommentCount,
    refetch: fetchComments,
  };
}
