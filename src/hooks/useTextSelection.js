'use client';

import { useState, useCallback, useEffect } from 'react';

export function useTextSelection() {
  const [selection, setSelection] = useState(null);
  const [tooltipPosition, setTooltipPosition] = useState(null);

  const handleMouseUp = useCallback((e) => {
    // Small delay to let browser finalize selection
    setTimeout(() => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.toString().trim()) {
        return;
      }

      const selectedText = sel.toString().trim();
      if (selectedText.length === 0) return;

      const range = sel.getRangeAt(0);

      // Find the page where the selection started (legacy compatibility fields)
      let pageElement = range.startContainer.parentElement;
      while (pageElement && !pageElement.closest('[data-page-number]')) {
        pageElement = pageElement.parentElement;
      }

      if (!pageElement) return;

      const pageWrapper = pageElement.closest('[data-page-number]');
      if (!pageWrapper) return;

      const pageNumber = parseInt(pageWrapper.getAttribute('data-page-number'), 10);
      const pageRect = pageWrapper.getBoundingClientRect();

      // Get all client rects of the selection
      const clientRects = Array.from(range.getClientRects());
      if (clientRects.length === 0) return;

      // Group selection rects by owning page to support cross-page selections.
      const pageWrappers = Array.from(document.querySelectorAll('[data-page-number]'));
      const pageBuckets = new Map();
      for (const r of clientRects) {
        const owner = getBestPageWrapperForRect(r, pageWrappers);
        if (!owner) continue;
        const ownerPageNumber = parseInt(owner.getAttribute('data-page-number'), 10);
        if (!ownerPageNumber) continue;
        const ownerRect = owner.getBoundingClientRect();
        const overlap = getIntersectionRect(r, ownerRect);
        if (!overlap) continue;

        const normalized = {
          x: clamp(((overlap.left - ownerRect.left) / ownerRect.width) * 100, 0, 100),
          y: clamp(((overlap.top - ownerRect.top) / ownerRect.height) * 100, 0, 100),
          width: clamp((overlap.width / ownerRect.width) * 100, 0, 100),
          height: clamp((overlap.height / ownerRect.height) * 100, 0, 100),
        };
        if (normalized.width <= 0 || normalized.height <= 0) continue;
        if (isLikelySelectionArtifact(normalized)) continue;

        if (!pageBuckets.has(ownerPageNumber)) pageBuckets.set(ownerPageNumber, []);
        pageBuckets.get(ownerPageNumber).push(normalized);
      }

      const segments = Array.from(pageBuckets.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([ownerPageNumber, ownerRects]) => ({
          pageNumber: ownerPageNumber,
          rects: mergeRects(ownerRects),
        }))
        .filter((segment) => segment.rects.length > 0);
      if (segments.length === 0) return;

      // Position tooltip near the end of selection
      const lastRect = clientRects[clientRects.length - 1];
      setTooltipPosition({
        x: lastRect.right,
        y: lastRect.bottom + 8,
      });

      setSelection({
        selectedText,
        pageNumber, // legacy: starting page number
        rects: segments[0]?.rects || [], // legacy: first page rects
        segments,
      });
    }, 10);
  }, []);

  const clearSelection = useCallback(() => {
    setSelection(null);
    setTooltipPosition(null);
    const sel = window.getSelection();
    if (sel) sel.removeAllRanges();
  }, []);

  // Clear selection when clicking outside
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (
        selection &&
        !e.target.closest('.selection-tooltip') &&
        !e.target.closest('.comment-popover')
      ) {
        // Only clear if not selecting new text
        const sel = window.getSelection();
        if (!sel || sel.isCollapsed) {
          clearSelection();
        }
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [selection, clearSelection]);

  return {
    selection,
    tooltipPosition,
    handleMouseUp,
    clearSelection,
  };
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function intersects(a, b) {
  const left = Math.max(a.left, b.left);
  const right = Math.min(a.right, b.right);
  const top = Math.max(a.top, b.top);
  const bottom = Math.min(a.bottom, b.bottom);
  return right > left && bottom > top;
}

function getIntersectionRect(a, b) {
  const left = Math.max(a.left, b.left);
  const right = Math.min(a.right, b.right);
  const top = Math.max(a.top, b.top);
  const bottom = Math.min(a.bottom, b.bottom);
  if (right <= left || bottom <= top) return null;
  return {
    left,
    right,
    top,
    bottom,
    width: right - left,
    height: bottom - top,
  };
}

function getBestPageWrapperForRect(rect, pageWrappers) {
  let best = null;
  let bestArea = 0;

  for (const wrapper of pageWrappers) {
    const wrapperRect = wrapper.getBoundingClientRect();
    const overlap = getIntersectionRect(rect, wrapperRect);
    if (!overlap) continue;
    const area = overlap.width * overlap.height;
    if (area > bestArea) {
      bestArea = area;
      best = wrapper;
    }
  }

  return best;
}

function isLikelySelectionArtifact(rect) {
  // Browser selection APIs can emit a giant block rect that covers most of the page
  // when selecting across page boundaries. Skip those synthetic boxes.
  const nearFullWidth = rect.width >= 95;
  const veryTall = rect.height >= 18;
  const hugeArea = rect.width * rect.height >= 1200;
  return (nearFullWidth && veryTall) || hugeArea;
}

// Merge rects that are on the same line
function mergeRects(rects) {
  if (rects.length <= 1) return rects;

  const sorted = [...rects].sort((a, b) => a.y - b.y || a.x - b.x);
  const merged = [sorted[0]];

  for (let i = 1; i < sorted.length; i++) {
    const current = sorted[i];
    const last = merged[merged.length - 1];

    // If on same line (y difference < height threshold) and overlapping/adjacent
    if (Math.abs(current.y - last.y) < current.height * 0.5) {
      // Merge horizontally
      const newX = Math.min(last.x, current.x);
      const newRight = Math.max(last.x + last.width, current.x + current.width);
      last.x = newX;
      last.width = newRight - newX;
      last.height = Math.max(last.height, current.height);
    } else {
      merged.push({ ...current });
    }
  }

  return merged;
}
