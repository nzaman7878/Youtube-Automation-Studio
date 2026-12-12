import React from 'react';
import { cn } from '../../utils/cn';
import { StudioEmptyState } from './StudioEmptyState';
import { StudioTableSkeleton } from './StudioSkeleton';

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
  isLoading?: boolean;
  loadingRowCount?: number;
  emptyTitle?: string;
  emptyMessage?: string;
  emptyActionLabel?: string;
  onEmptyAction?: () => void;
  ariaLabel?: string;
  className?: string;
}

export function StudioDataTable<T>({
  columns,
  rows,
  getRowKey,
  isLoading = false,
  loadingRowCount = 4,
  emptyTitle = 'No Matching Records',
  emptyMessage = 'No records found.',
  emptyActionLabel,
  onEmptyAction,
  ariaLabel,
  className,
}: StudioDataTableProps<T>): React.ReactElement {
  if (isLoading) {
    return (
      <div className={cn('overflow-x-auto', className)}>
        <StudioTableSkeleton
          columns={columns.length}
          rows={loadingRowCount}
          label={ariaLabel ? `Loading ${ariaLabel}` : 'Loading table rows'}
        />
      </div>
    );
  }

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
              <td colSpan={columns.length} className="p-4">
                <StudioEmptyState
                  title={emptyTitle}
                  description={emptyMessage}
                  actionLabel={emptyActionLabel}
                  onAction={onEmptyAction}
                />
              </td>
            </tr>
          ) : (
            rows.map((row, idx) => (
              <tr
                key={getRowKey(row, idx)}
                className="hover:bg-studio-surface-2/45 motion-snappy"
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
