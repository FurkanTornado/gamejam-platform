'use client';

export function PrintReportButton() {
  return (
    <button type="button" className="button button-secondary" onClick={() => window.print()}>
      Yazdır / PDF
    </button>
  );
}
