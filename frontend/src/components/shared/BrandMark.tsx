import { cn } from '../../lib/cn';

export interface BrandMarkProps {
  collapsed?: boolean;
  className?: string;
}

export function BrandMark({ collapsed = false, className }: BrandMarkProps) {
  return (
    <div className={cn('flex items-center gap-2.5 min-w-0', className)}>
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#C7D2FE] bg-gradient-to-br from-[#EDE9FE] via-[#E0E7FF] to-[#DBEAFE] shadow-[0_1px_2px_rgba(99,91,219,0.12)]">
        <svg
          viewBox="0 0 24 24"
          className="h-4 w-4 text-[#5145CD]"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <rect x="3" y="4" width="6" height="6" rx="1.5" />
          <rect x="15" y="4" width="6" height="6" rx="1.5" />
          <rect x="9" y="14" width="6" height="6" rx="1.5" />
          <path d="M9 7h6" />
          <path d="M6 10v2.5A1.5 1.5 0 0 0 7.5 14H12" />
          <path d="M18 10v2.5A1.5 1.5 0 0 1 16.5 14H12" />
        </svg>
      </div>
      {!collapsed ? (
        <div className="flex items-baseline gap-1.5 min-w-0">
          <span className="text-sm font-semibold tracking-tight text-[#1E293B] truncate">
            AgentFlow
          </span>
          <span className="text-[11px] font-semibold text-[#635BDB]">Studio</span>
        </div>
      ) : null}
    </div>
  );
}
