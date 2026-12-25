import React from 'react';
import '../styles/tokens.css';
import { formatCurrency } from '../utils/formatCurrency';

export function InvoiceTable({ rows, density = 'default', sortBy, onSort, onSelect, loading }) {
  const densityClass = density === 'compact' ? 'density-compact' : density === 'comfortable' ? 'density-comfortable' : 'density-default';
  if (loading) {
    return <div className="table-wrap table-skeleton" data-variant="loading" />;
  }
  if (!rows || rows.length === 0) {
    return <div className="table-wrap table-empty" data-variant="empty">No invoices yet</div>;
  }
  return (
    <div className={`table-wrap ${densityClass}`} data-token="$spacing.density.default">
      <table className="ledger-table">
        <thead>
          <tr>
            <th aria-sort={sortBy === 'id' ? 'ascending' : 'none'}>
              <button type="button" className="sort-btn" onClick={() => onSort('id')}>Invoice</button>
            </th>
            <th>Customer</th>
            <th className="num">Amount</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(row => (
            <tr key={row.id} className={row.selected ? 'row-selected' : 'row-hover'} onClick={() => onSelect(row.id)}>
              <td>{row.id}</td>
              <td className="truncate">{row.customer || '—'}</td>
              <td className="num">{formatCurrency(row.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
