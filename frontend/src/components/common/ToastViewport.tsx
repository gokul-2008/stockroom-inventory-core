import React from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { useAppContext } from '../../context/AppContext';

export const ToastViewport: React.FC = () => {
  const { toasts, dismissToast } = useAppContext();

  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="fixed right-4 bottom-4 z-50 flex w-full max-w-[calc(100vw-2rem)] sm:max-w-sm flex-col gap-2"
    >
      {toasts.map((toast) => {
        const toneStyles = {
          success: 'border-[#176B52]/40 bg-[#FCFBF8] text-[#20232C]',
          warning: 'border-[#D5A52E]/60 bg-[#FCFBF8] text-[#20232C]',
          error: 'border-[#D95355]/55 bg-[#FCFBF8] text-[#20232C]',
          info: 'border-[#3457D5]/40 bg-[#FCFBF8] text-[#20232C]',
        }[toast.tone];

        const Icon = {
          success: CheckCircle2,
          warning: AlertTriangle,
          error: XCircle,
          info: Info,
        }[toast.tone];

        const iconColor = {
          success: 'text-[#176B52]',
          warning: 'text-[#B58618]',
          error: 'text-[#D95355]',
          info: 'text-[#3457D5]',
        }[toast.tone];

        return (
          <div
            key={toast.id}
            role="status"
            className={`flex items-start gap-3 rounded-md border p-3.5 shadow-lg ${toneStyles}`}
          >
            <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${iconColor}`} aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-[#20232C]">{toast.title}</p>
              {toast.description && (
                <p className="mt-0.5 text-xs leading-relaxed text-[#5B635E]">
                  {toast.description}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              aria-label="Dismiss notification"
              className="rounded-md p-1 text-[#69716B] hover:bg-[#F5F2EA] hover:text-[#20232C]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
};
