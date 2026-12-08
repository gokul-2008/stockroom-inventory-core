import React from 'react';
import { AlertCircle, Inbox } from 'lucide-react';

export const PageHeader: React.FC<{
  title: string;
  subtitle?: string;
  eyebrow?: string;
  icon?: React.ReactNode;
  accentHex?: string;
  actions?: React.ReactNode;
}> = ({ title, subtitle, eyebrow, icon, accentHex, actions }) => (
  <div className="mb-6 flex flex-col gap-3 border-b border-[#DDDCD2] pb-4 sm:flex-row sm:items-end sm:justify-between">
    <div className="flex min-w-0 items-start gap-3.5">
      {icon && (
        <div
          className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-[#DDDCD2] bg-[#FCFBF8]"
          style={
            accentHex
              ? {
                  borderColor: `${accentHex}38`,
                  backgroundColor: `${accentHex}14`,
                  color: accentHex,
                }
              : undefined
          }
        >
          {icon}
        </div>
      )}
      <div className="min-w-0">
        {eyebrow && (
          <p
            className="mb-0.5 font-mono text-[11px] font-semibold tracking-wider uppercase"
            style={{ color: accentHex || '#69716B' }}
          >
            {eyebrow}
          </p>
        )}
        <h1 className="font-display text-2xl font-bold tracking-tight text-[#20232C]">
          {title}
        </h1>
        {subtitle && (
          <p className="mt-1 text-[13px] leading-relaxed text-[#5B635E]">{subtitle}</p>
        )}
      </div>
    </div>
    {actions && (
      <div className="flex flex-wrap items-center gap-2.5 shrink-0">{actions}</div>
    )}
  </div>
);

export const EmptyState: React.FC<{
  title: string;
  description: string;
  action?: React.ReactNode;
}> = ({ title, description, action }) => (
  <div className="flex flex-col items-center justify-center rounded-md border border-[#DDDCD2] bg-[#FCFBF8] px-6 py-12 text-center">
    <div className="flex h-11 w-11 items-center justify-center rounded-md border border-[#DDDCD2] bg-[#F5F2EA] text-[#69716B]">
      <Inbox className="h-5 w-5" aria-hidden="true" />
    </div>
    <h3 className="mt-4 font-display text-base font-semibold text-[#20232C]">
      {title}
    </h3>
    <p className="mt-1.5 max-w-md text-xs leading-relaxed text-[#5B635E]">
      {description}
    </p>
    {action && <div className="mt-5">{action}</div>}
  </div>
);

export const ErrorState: React.FC<{
  title?: string;
  message: string;
  onRetry?: () => void;
}> = ({ title = 'Unable to load records', message, onRetry }) => (
  <div className="flex flex-col items-center justify-center rounded-md border border-[#D95355]/45 bg-[#FCFBF8] px-6 py-10 text-center">
    <div className="flex h-10 w-10 items-center justify-center rounded-md border border-[#D95355]/45 bg-[#D95355]/10 text-[#AD2F31]">
      <AlertCircle className="h-5 w-5" aria-hidden="true" />
    </div>
    <h3 className="mt-3 font-display text-base font-semibold text-[#20232C]">
      {title}
    </h3>
    <p className="mt-1 max-w-md text-xs text-[#5B635E]">{message}</p>
    {onRetry && (
      <button
        type="button"
        onClick={onRetry}
        className="mt-4 rounded-md border border-[#DDDCD2] bg-[#F5F2EA] px-4 py-2 text-xs font-medium text-[#20232C] hover:bg-[#E9E5DA]"
      >
        Retry Request
      </button>
    )}
  </div>
);

export const TableSkeleton: React.FC<{ rows?: number; cols?: number }> = ({
  rows = 6,
  cols = 6,
}) => (
  <div className="overflow-hidden rounded-md border border-[#DDDCD2] bg-[#FCFBF8]">
    <div className="border-b border-[#DDDCD2] bg-[#F5F2EA] px-4 py-3">
      <div className="h-3 w-48 animate-pulse rounded-sm bg-[#DDDCD2]" />
    </div>
    <div className="divide-y divide-[#DDDCD2]">
      {Array.from({ length: rows }).map((_, rIdx) => (
        <div key={rIdx} className="grid grid-cols-6 gap-4 px-4 py-3.5">
          {Array.from({ length: cols }).map((__, cIdx) => (
            <div
              key={cIdx}
              className="h-3.5 animate-pulse rounded-sm bg-[#ECEAE2]"
            />
          ))}
        </div>
      ))}
    </div>
  </div>
);
