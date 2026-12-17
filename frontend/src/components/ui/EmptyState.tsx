import type { ReactNode } from 'react';
import { Inbox } from 'lucide-react';
import { cn } from '../../lib/cn';

export interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center text-center rounded-2xl border border-dashed border-[#CBD5E1] bg-[#F8FAFC] px-5 py-8',
        className,
      )}
    >
      <div className="mb-2.5 flex h-9 w-9 items-center justify-center rounded-xl border border-[#DDD6FE] bg-[#EDE9FE] text-[#635BDB]">
        {icon ?? <Inbox className="h-4 w-4" aria-hidden="true" />}
      </div>
      <h3 className="text-sm font-semibold text-[#1E293B]">{title}</h3>
      <p className="mt-1 max-w-md text-xs text-[#64748B] leading-relaxed">{description}</p>
      {action ? <div className="mt-3.5">{action}</div> : null}
    </div>
  );
}
