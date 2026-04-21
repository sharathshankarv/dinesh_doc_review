'use client';

import { useState } from 'react';
import { User } from 'lucide-react';

export default function UsernameModal({ onSubmit }) {
  const [name, setName] = useState('');

  const handleSubmit = (e) => {
    e.preventDefault();
    if (name.trim()) {
      onSubmit(name.trim());
    }
  };

  return (
    <div className="modal-overlay">
      <div className="modal-content">
        <div className="modal-icon">
          <User size={28} />
        </div>
        <h2>Welcome!</h2>
        <p>Enter your name to start collaborating on documents</p>
        <form onSubmit={handleSubmit}>
          <input
            className="modal-input"
            type="text"
            placeholder="Your display name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
            maxLength={30}
            id="username-input"
          />
          <button
            className="modal-submit-btn"
            type="submit"
            disabled={!name.trim()}
            id="username-submit-btn"
          >
            Get Started
          </button>
        </form>
      </div>
    </div>
  );
}
