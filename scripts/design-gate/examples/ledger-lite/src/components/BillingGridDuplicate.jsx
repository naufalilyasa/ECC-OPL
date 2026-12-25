import React from 'react';
import '../styles/tokens.css';
import { formatCurrency } from '../utils/formatCurrency';

// Intentionally planted near-duplicate component to validate component-registry duplication detection
export function BillingGridDuplicate({ rows, density = 'default', sortBy, onSort, loading }) {
  const densityClass = density === 'compact' ? 'density-compact' : 'density-default';
  if (loading) {
    return <div className="table-wrap table-skeleton" data-variant="loading" />;
  }
  return (
    <div className={`table-wrap ${densityClass}`}>
      <table className="ledger-table">
        <thead>
          <tr>
            <th aria-sort={sortBy === 'id' ? 'ascending' : 'none'}>
              <button type="button" className="sort-btn" onClick={() => onSort('id')}>Bill</button>
            </th>
            <th>Client</th>
            <th className="num">Total</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(row => (
            <tr key={row.id} className="row-hover">
              <td>{row.id}</td>
              <td className="truncate">{row.client || '—'}</td>
              <td className="num">{formatCurrency(row.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
