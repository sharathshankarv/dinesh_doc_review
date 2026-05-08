'use client';

import { useState, useEffect, useCallback, useRef } from 'react';

export function useAnnotations(documentId) {
  const [annotations, setAnnotations] = useState([]);
  const [loading, setLoading] = useState(true);
  const intervalRef = useRef(null);

  const fetchAnnotations = useCallback(async () => {
    if (!documentId) return;
    try {
      const res = await fetch(`/api/annotations?documentId=${documentId}`);
      if (res.ok) {
        const data = await res.json();
        setAnnotations(data);
      }
    } catch (err) {
      console.error('Failed to fetch annotations:', err);
    } finally {
      setLoading(false);
    }
  }, [documentId]);

  // Initial fetch
  useEffect(() => {
    fetchAnnotations();
  }, [fetchAnnotations]);

  // Poll for updates every 3 seconds
  useEffect(() => {
    if (!documentId) return;
    intervalRef.current = setInterval(fetchAnnotations, 3000);
    return () => clearInterval(intervalRef.current);
  }, [documentId, fetchAnnotations]);

  const addAnnotation = useCallback(async (annotation) => {
    try {
      const res = await fetch('/api/annotations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(annotation),
      });
      if (res.ok) {
        const newAnnotation = await res.json();
        setAnnotations((prev) => [...prev, newAnnotation]);
        return newAnnotation;
      }
    } catch (err) {
      console.error('Failed to add annotation:', err);
    }
    return null;
  }, []);

  const removeAnnotation = useCallback(async (id) => {
    try {
      const res = await fetch(`/api/annotations?id=${id}`, { method: 'DELETE' });
      if (res.ok) {
        setAnnotations((prev) => prev.filter((a) => a.id !== id));
      }
    } catch (err) {
      console.error('Failed to remove annotation:', err);
    }
  }, []);

  const updateAnnotation = useCallback(async ({ id, ...patch }) => {
    try {
      const res = await fetch('/api/annotations', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, ...patch }),
      });
      if (res.ok) {
        const updated = await res.json();
        setAnnotations((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
        return updated;
      }
    } catch (err) {
      console.error('Failed to update annotation:', err);
    }
    return null;
  }, []);

  const getAnnotationsForPage = useCallback(
    (pageNumber) => {
      return annotations.filter((a) => a.pageNumber === pageNumber);
    },
    [annotations]
  );

  return {
    annotations,
    loading,
    addAnnotation,
    updateAnnotation,
    removeAnnotation,
    getAnnotationsForPage,
    refetch: fetchAnnotations,
  };
}
