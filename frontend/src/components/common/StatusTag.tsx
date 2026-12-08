import React from 'react';
import {
  AlertTriangle,
  Check,
  Clock,
  Minus,
  Sparkles,
  Truck,
  Wrench,
  X,
} from 'lucide-react';

export type StatusTone =
  | 'neutral'
  | 'success'
  | 'warning'
  | 'danger'
  | 'info'
  | 'indigo'
  | 'magenta'
  | 'orange'
  | 'teal';

const TONE_MAP: Record<StatusTone, { classes: string; icon: React.ReactNode }> = {
  success: {
    classes: 'border-[#176B52]/30 bg-[#176B52]/10 text-[#135944]',
    icon: <Check className="h-3 w-3 shrink-0" aria-hidden="true" />,
  },
  warning: {
    classes: 'border-[#D5A52E]/50 bg-[#D5A52E]/16 text-[#7A590D]',
    icon: <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />,
  },
  orange: {
    classes: 'border-[#D96B32]/40 bg-[#D96B32]/12 text-[#A84C1C]',
    icon: <Truck className="h-3 w-3 shrink-0" aria-hidden="true" />,
  },
  danger: {
    classes: 'border-[#D95355]/45 bg-[#D95355]/12 text-[#AD2F31]',
    icon: <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />,
  },
  info: {
    classes: 'border-[#3457D5]/30 bg-[#3457D5]/10 text-[#2442B0]',
    icon: <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />,
  },
  indigo: {
    classes: 'border-[#5946B8]/30 bg-[#A995E8]/20 text-[#453599]',
    icon: <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />,
  },
  magenta: {
    classes: 'border-[#B83F78]/35 bg-[#B83F78]/12 text-[#962D5F]',
    icon: <Wrench className="h-3 w-3 shrink-0" aria-hidden="true" />,
  },
  teal: {
    classes: 'border-[#36A6A0]/40 bg-[#36A6A0]/14 text-[#166661]',
    icon: <Check className="h-3 w-3 shrink-0" aria-hidden="true" />,
  },
  neutral: {
    classes: 'border-[#DDDCD2] bg-[#F5F2EA] text-[#5B635E]',
    icon: <Minus className="h-3 w-3 shrink-0" aria-hidden="true" />,
  },
};

export function resolveStatusTone(status: string): StatusTone {
  const s = status.toUpperCase();
  if (
    ['COMPLETED', 'APPROVED', 'IN_STOCK', 'ACTIVE', 'RETURNED', 'REPAIRED', 'NEW', 'PROCESSED', 'GOODS_RECEIVED', 'SERVICE_RETURN'].includes(s)
  ) {
    return 'success';
  }
  if (['WAREHOUSE', 'VALID', 'OPEN_BOX'].includes(s)) {
    return 'teal';
  }
  if (['RETAIL_STORE', 'TRANSFER', 'IN_TRANSIT', 'DISPATCHED', 'SENT'].includes(s)) {
    return 'orange';
  }
  if (['PENDING_APPROVAL', 'IN_PROGRESS', 'VALIDATING', 'QUEUED', 'PROCESSING'].includes(s)) {
    return 'indigo';
  }
  if (['UNDER_REPAIR', 'REPORTED', 'SERVICE_DISPATCH'].includes(s)) {
    return 'magenta';
  }
  if (['REQUESTED', 'PARTIALLY_RECEIVED', 'OPEN', 'DEMO', 'RESERVED', 'SKIPPED_DUPLICATE', 'CORRECTED', 'STOCK_ADJUSTMENT', 'RETURN'].includes(s)) {
    return 'warning';
  }
  if (
    ['FAULTY', 'DAMAGED', 'UNREPAIRABLE', 'REJECTED', 'FAILED', 'COMPLETED_WITH_ERRORS', 'SERVICE_FAULTY', 'LOW_STOCK', 'DISCREPANCY', 'CANCELLED', 'INVALID', 'GOODS_DISPATCHED'].includes(s)
  ) {
    return 'danger';
  }
  if (['PRODUCTS', 'IMPORTS', 'ORGANISATIONS', 'REPORTS'].includes(s)) {
    return 'info';
  }
  return 'neutral';
}

const LABEL_OVERRIDES: Record<string, string> = {
  DEMO: 'Demo Stock',
  SERVICE_FAULTY: 'Service Faulty',
};

export const StatusTag: React.FC<{
  label: string;
  tone?: StatusTone;
  showIcon?: boolean;
}> = ({ label, tone, showIcon = true }) => {
  const resolved = tone ?? resolveStatusTone(label);
  const spec = TONE_MAP[resolved];
  const readable = LABEL_OVERRIDES[label.toUpperCase()] || label.replace(/_/g, ' ');

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium tracking-tight whitespace-nowrap shrink-0 ${spec.classes}`}
    >
      {showIcon &&
        (resolved === 'danger' && label === 'REJECTED' ? (
          <X className="h-3 w-3 shrink-0" aria-hidden="true" />
        ) : (
          spec.icon
        ))}
      <span>{readable}</span>
    </span>
  );
};
