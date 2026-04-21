'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { FileText, Clock, HardDrive } from 'lucide-react';
import PDFUploader from '@/components/PDFUploader';
import UsernameModal from '@/components/UsernameModal';
import { useUser } from '@/hooks/useUser';

function formatFileSize(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

function formatDate(dateString) {
  const date = new Date(dateString);
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export default function HomePage() {
  const router = useRouter();
  const { setUsername, needsUsername, isReady } = useUser();
  const [documents, setDocuments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [viewModeChoice, setViewModeChoice] = useState(null);
  const [savingViewMode, setSavingViewMode] = useState(false);
  const [viewModeError, setViewModeError] = useState('');

  useEffect(() => {
    fetchDocuments();
  }, []);

  const fetchDocuments = async () => {
    try {
      const res = await fetch('/api/documents');
      if (res.ok) {
        const docs = await res.json();
        setDocuments(docs);
      }
    } catch (err) {
      console.error('Failed to fetch documents:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleUpload = (document) => {
    if (document.originalExtension?.toLowerCase() === '.docx') {
      setViewModeChoice(document);
      return;
    }
    router.push(`/viewer/${document.id}`);
  };

  const confirmViewMode = async (viewMode) => {
    if (!viewModeChoice?.id) return;
    setSavingViewMode(true);
    setViewModeError('');
    try {
      const res = await fetch(`/api/documents/${viewModeChoice.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ viewMode }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Could not save viewing mode');
      }
      const id = viewModeChoice.id;
      setViewModeChoice(null);
      router.push(`/viewer/${id}`);
    } catch (e) {
      console.error(e);
      setViewModeError(e.message || 'Something went wrong');
    } finally {
      setSavingViewMode(false);
    }
  };

  if (!isReady) return null;

  return (
    <>
      {needsUsername && <UsernameModal onSubmit={setUsername} />}

      {viewModeChoice && (
        <div
          className="view-mode-modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="view-mode-title"
        >
          <div className="view-mode-modal">
            <h3 id="view-mode-title">How do you want to open this Word file?</h3>
            <p>
              Choose <strong>PDF</strong> for the existing converted-PDF experience, or{' '}
              <strong>DOCX</strong> to edit in the browser (open-source Word editor) with comments.
            </p>
            {viewModeError && (
              <p style={{ color: 'var(--accent-danger)', fontSize: '0.85rem', marginBottom: 12 }}>
                {viewModeError}
              </p>
            )}
            <div className="view-mode-actions">
              <button
                type="button"
                className="view-mode-btn view-mode-btn-primary"
                disabled={savingViewMode}
                onClick={() => confirmViewMode('pdf')}
              >
                {savingViewMode ? 'Opening…' : 'Open as PDF'}
              </button>
              <button
                type="button"
                className="view-mode-btn view-mode-btn-primary"
                disabled={savingViewMode}
                onClick={() => confirmViewMode('docx')}
              >
                {savingViewMode ? 'Opening…' : 'Open as DOCX (editor)'}
              </button>
              <button
                type="button"
                className="view-mode-btn"
                disabled={savingViewMode}
                onClick={() => setViewModeChoice(null)}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      <main className="landing-page">
        <header className="landing-header">
          <h1>DocReview</h1>
          <p>
            Upload PDF, DOC, DOCX, PPT, or PPTX files. For DOCX you can annotate in Word layout or
            use the converted PDF.
          </p>
        </header>

        <PDFUploader onUpload={handleUpload} />

        <section className="documents-section" id="documents-section">
          <h2>Recent Documents</h2>

          {loading ? (
            <div className="no-documents">
              <div className="loading-spinner" style={{ margin: '0 auto' }} />
            </div>
          ) : documents.length === 0 ? (
            <div className="no-documents">
              <p>No documents yet. Upload your first file to get started!</p>
            </div>
          ) : (
            <div className="documents-grid">
              {documents
                .sort((a, b) => new Date(b.uploadedAt) - new Date(a.uploadedAt))
                .map((doc) => (
                  <a
                    key={doc.id}
                    href={`/viewer/${doc.id}`}
                    className="document-card"
                    id={`doc-${doc.id}`}
                  >
                    <div className="document-card-icon">
                      <FileText size={22} />
                    </div>
                    <h3>{doc.name}</h3>
                    <div className="document-card-meta">
                      <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                        <Clock size={12} />
                        {formatDate(doc.uploadedAt)}
                      </span>
                      <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                        <HardDrive size={12} />
                        {formatFileSize(doc.size)}
                      </span>
                    </div>
                  </a>
                ))}
            </div>
          )}
        </section>
      </main>
    </>
  );
}
