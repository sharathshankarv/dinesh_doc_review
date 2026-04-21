'use client';

export default function PptOfficeViewer({ fileUrl }) {
  const officeUrl = `https://view.officeapps.live.com/op/embed.aspx?src=${encodeURIComponent(fileUrl)}`;

  return (
    <div
      style={{
        height: '100%',
        width: '100%',
        background: '#0b1220',
      }}
    >
      <iframe
        src={officeUrl}
        title="PowerPoint viewer"
        style={{ width: '100%', height: '100%', border: 0 }}
        allowFullScreen
      />
    </div>
  );
}
