import { useEffect, useId } from 'react';
import type { ReactNode } from 'react';
import { X } from 'lucide-react';
import { cn } from '../../lib/cn';

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  maxWidthClassName?: string;
}

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  maxWidthClassName = 'max-w-lg',
}: ModalProps) {
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    if (!open) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#020617]/75"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        onClick={(e) => e.stopPropagation()}
        className={cn(
          'w-full rounded-xl border border-[rgba(148,163,184,0.24)] bg-[#0f172a] shadow-2xl overflow-hidden',
          maxWidthClassName,
        )}
      >
        <div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-[rgba(148,163,184,0.14)]">
          <div className="min-w-0">
            <h2 id={titleId} className="text-base font-semibold text-[#f8fafc]">
              {title}
            </h2>
            {description ? (
              <p id={descriptionId} className="mt-1 text-xs text-[#94a3b8]">
                {description}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="rounded-md p-1.5 text-[#94a3b8] hover:bg-[rgba(148,163,184,0.1)] hover:text-[#f8fafc] transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 max-h-[70vh] overflow-y-auto">{children}</div>

        {footer ? (
          <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-[rgba(148,163,184,0.14)] bg-[#0b1120]/60">
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
}
