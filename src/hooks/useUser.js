'use client';

import { useState, useEffect, useCallback } from 'react';

const USER_COLORS = [
  '#6366f1', '#8b5cf6', '#ec4899', '#f59e0b',
  '#10b981', '#3b82f6', '#ef4444', '#14b8a6',
  '#f97316', '#06b6d4', '#84cc16', '#a855f7',
];

function getRandomColor() {
  return USER_COLORS[Math.floor(Math.random() * USER_COLORS.length)];
}

export function useUser() {
  const [username, setUsernameState] = useState('');
  const [userColor, setUserColor] = useState('');
  const [isReady, setIsReady] = useState(false);

  useEffect(() => {
    const savedName = localStorage.getItem('pdf-viewer-username');
    const savedColor = localStorage.getItem('pdf-viewer-usercolor');

    if (savedName) {
      setUsernameState(savedName);
      setUserColor(savedColor || getRandomColor());
    }
    setIsReady(true);
  }, []);

  const setUsername = useCallback((name) => {
    const color = getRandomColor();
    setUsernameState(name);
    setUserColor(color);
    localStorage.setItem('pdf-viewer-username', name);
    localStorage.setItem('pdf-viewer-usercolor', color);
  }, []);

  const needsUsername = isReady && !username;

  return { username, userColor, setUsername, needsUsername, isReady };
}
