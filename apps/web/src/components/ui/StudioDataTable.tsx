import React from 'react';
import { cn } from '../../utils/cn';

export interface StudioDataColumn<T> {
  key: string;
  header: string;
  align?: 'left' | 'right';
  render: (row: T) => React.ReactNode;
}

export interface StudioDataTableProps<T> {
  columns: readonly StudioDataColumn<T>[];
  rows: readonly T[];
  getRowKey: (row: T, index: number) => string;
  emptyMessage?: string;
  ariaLabel?: string;
  className?: string;
}

export function StudioDataTable<T>({
  columns,
  rows,
  getRowKey,
  emptyMessage = 'No records found.',
  ariaLabel,
  className,
}: StudioDataTableProps<T>): React.ReactElement {
  return (
    <div className={cn('overflow-x-auto', className)}>
      <table aria-label={ariaLabel} className="w-full text-left border-collapse text-sm">
        <thead>
          <tr className="border-b border-studio-border-subtle text-[11px] font-mono uppercase tracking-wider text-studio-text-muted bg-studio-base/50">
            {columns.map((col) => (
              <th
                key={col.key}
                className={cn(
                  'py-3 px-4 font-semibold',
                  col.align === 'right' ? 'text-right' : 'text-left',
                )}
              >
                {col.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-studio-border-subtle">
          {rows.length === 0 ? (
            <tr>
              <td
                colSpan={columns.length}
                className="py-8 px-4 text-center text-xs text-studio-text-muted"
              >
                {emptyMessage}
              </td>
            </tr>
          ) : (
            rows.map((row, idx) => (
              <tr
                key={getRowKey(row, idx)}
                className="hover:bg-studio-surface-2/45 transition-colors"
              >
                {columns.map((col) => (
                  <td
                    key={col.key}
                    className={cn(
                      'py-3 px-4',
                      col.align === 'right' ? 'text-right' : 'text-left',
                    )}
                  >
                    {col.render(row)}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
