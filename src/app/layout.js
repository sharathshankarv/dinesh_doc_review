import './globals.css';

export const metadata = {
  title: 'DocReview - Collaborative PDF Viewer',
  description: 'Upload, annotate, and review PDF documents collaboratively. Select text, add comments, and share feedback in real-time.',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>
        <div className="app-container">
          {children}
        </div>
      </body>
    </html>
  );
}
