import React from 'react';
import { KpiSummaryCard } from '../components/KpiSummaryCard';
import { InvoiceTable } from '../components/InvoiceTable';
import { BillingGridDuplicate } from '../components/BillingGridDuplicate';

export function InvoicesPage({ summary, invoices, bills }) {
  return (
    <main className="invoices-page">
      <section id="invoice-kpi-summary">
        <KpiSummaryCard label="Open Receivables" value={summary.open} trend="+4.2%" variant="positive" />
      </section>
      <section id="invoice-ledger-table">
        <InvoiceTable rows={invoices} density="default" sortBy="id" onSort={() => {}} onSelect={() => {}} loading={false} />
        <BillingGridDuplicate rows={bills} density="default" sortBy="id" onSort={() => {}} loading={false} />
      </section>
    </main>
  );
}
