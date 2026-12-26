'use client';

export function PrintReportButton() {
  return (
    <button type="button" className="btn btn-ghost" onClick={() => window.print()}>
      Yazdır / PDF
    </button>
  );
}
