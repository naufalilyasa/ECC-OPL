import React from 'react';
import '../styles/kpi.css';

export function KpiSummaryCard({ label, value, trend, variant = 'neutral' }) {
  const badgeClass = variant === 'positive' ? 'kpi-positive' : 'kpi-neutral';
  return (
    <article className="kpi-card" data-variant={variant} data-token="$colors.surface">
      <header className="kpi-header">
        <h3 className="kpi-label">{label}</h3>
      </header>
      <p className="kpi-value">{value}</p>
      <footer className="kpi-footer">
        <span className={badgeClass}>{trend}</span>
      </footer>
    </article>
  );
}
