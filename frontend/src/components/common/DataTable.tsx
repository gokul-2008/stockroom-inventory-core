import React, { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { useAppContext } from '../../context/AppContext';
import { EmptyState, TableSkeleton } from './StateViews';

export interface ColumnDef<T> {
  key: string;
  header: string;
  align?: 'left' | 'right';
  sortValue?: (row: T) => string | number;
  render: (row: T) => React.ReactNode;
  widthClass?: string;
}

interface DataTableProps<T> {
  data: T[];
  columns: ColumnDef<T>[];
  keyExtractor: (row: T) => string;
  onRowClick?: (row: T) => void;
  pageSize?: number;
  isLoading?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: React.ReactNode;
}

export function DataTable<T>({
  data,
  columns,
  keyExtractor,
  onRowClick,
  pageSize = 10,
  isLoading = false,
  emptyTitle = 'No matching records',
  emptyDescription = 'Adjust active filters or create a new record to populate this view.',
  emptyAction,
}: DataTableProps<T>) {
  const { denseTables } = useAppContext();
  const [sortKey, setSortKey] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);

  useEffect(() => {
    setPage(1);
  }, [data.length]);

  const sortedData = useMemo(() => {
    if (!sortKey) return data;
    const col = columns.find((c) => c.key === sortKey);
    if (!col?.sortValue) return data;
    const copy = [...data];
    copy.sort((a, b) => {
      const va = col.sortValue!(a);
      const vb = col.sortValue!(b);
      if (typeof va === 'number' && typeof vb === 'number') {
        return sortDir === 'asc' ? va - vb : vb - va;
      }
      return sortDir === 'asc'
        ? String(va).localeCompare(String(vb))
        : String(vb).localeCompare(String(va));
    });
    return copy;
  }, [data, columns, sortKey, sortDir]);

  const totalPages = Math.max(1, Math.ceil(sortedData.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginatedRows = sortedData.slice((safePage - 1) * pageSize, safePage * pageSize);

  const handleSort = (key: string) => {
    setPage(1);
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir('asc');
    }
  };

  if (isLoading) {
    return <TableSkeleton rows={6} cols={Math.min(6, columns.length)} />;
  }

  if (data.length === 0) {
    return (
      <EmptyState
        title={emptyTitle}
        description={emptyDescription}
        action={emptyAction}
      />
    );
  }

  const headPad = denseTables ? 'px-3.5 py-2.5' : 'px-4 py-3';
  const cellPad = denseTables ? 'px-3.5 py-3' : 'px-4 py-3.5';

  return (
    <div className="overflow-hidden rounded-md border border-[#DDDCD2] bg-[#FCFBF8] shadow-[0_1px_2px_rgba(32,35,44,0.03)]">
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-[13px]">
          <thead>
            <tr className="border-b border-[#DDDCD2] bg-[#F5F2EA]">
              {columns.map((col) => {
                const sortable = Boolean(col.sortValue);
                const isSorted = sortKey === col.key;
                return (
                  <th
                    key={col.key}
                    scope="col"
                    className={`${headPad} text-xs font-semibold tracking-wide text-[#5B635E] whitespace-nowrap ${
                      col.align === 'right' ? 'text-right' : 'text-left'
                    } ${col.widthClass || ''}`}
                  >
                    {sortable ? (
                      <button
                        type="button"
                        onClick={() => handleSort(col.key)}
                        className={`inline-flex items-center gap-1.5 rounded-sm transition-colors hover:text-[#20232C] focus-visible:outline-2 focus-visible:outline-[#3457D5] ${
                          col.align === 'right' ? 'flex-row-reverse' : ''
                        }`}
                      >
                        <span className={isSorted ? 'text-[#3457D5]' : ''}>{col.header}</span>
                        {isSorted ? (
                          sortDir === 'asc' ? (
                            <ArrowUp className="h-3.5 w-3.5 text-[#3457D5]" />
                          ) : (
                            <ArrowDown className="h-3.5 w-3.5 text-[#3457D5]" />
                          )
                        ) : (
                          <ArrowUpDown className="h-3 w-3 opacity-55" />
                        )}
                      </button>
                    ) : (
                      col.header
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-[#DDDCD2]">
            {paginatedRows.map((row) => (
              <tr
                key={keyExtractor(row)}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
                className={`transition-colors ${
                  onRowClick
                    ? 'cursor-pointer hover:bg-[#3457D5]/[0.04]'
                    : 'hover:bg-[#F5F2EA]/60'
                }`}
              >
                {columns.map((col) => (
                  <td
                    key={col.key}
                    className={`${cellPad} align-middle text-[#20232C] ${
                      col.align === 'right' ? 'text-right tabular-nums' : 'text-left'
                    }`}
                  >
                    {col.render(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#DDDCD2] bg-[#F5F2EA]/70 px-4 py-2.5 text-xs text-[#5B635E]">
        <span className="tabular-nums">
          Showing {(safePage - 1) * pageSize + 1}–
          {Math.min(safePage * pageSize, sortedData.length)} of {sortedData.length} record(s)
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={safePage <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="inline-flex h-8 items-center gap-1 rounded-md border border-[#DDDCD2] bg-[#FCFBF8] px-2.5 text-xs font-medium text-[#20232C] transition-colors disabled:opacity-40 hover:bg-[#F5F2EA]"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
            <span>Prev</span>
          </button>
          <span className="px-2.5 font-mono text-xs tabular-nums text-[#20232C]">
            {safePage} / {totalPages}
          </span>
          <button
            type="button"
            disabled={safePage >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            className="inline-flex h-8 items-center gap-1 rounded-md border border-[#DDDCD2] bg-[#FCFBF8] px-2.5 text-xs font-medium text-[#20232C] transition-colors disabled:opacity-40 hover:bg-[#F5F2EA]"
          >
            <span>Next</span>
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
