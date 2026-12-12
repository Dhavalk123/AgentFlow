import { cn } from '../../lib/cn';

export interface BrandMarkProps {
  collapsed?: boolean;
  className?: string;
}

export function BrandMark({ collapsed = false, className }: BrandMarkProps) {
  return (
    <div className={cn('flex items-center gap-2.5 min-w-0', className)}>
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[rgba(129,140,248,0.35)] bg-[rgba(129,140,248,0.12)]">
        <svg
          viewBox="0 0 24 24"
          className="h-4.5 w-4.5 text-[#818cf8]"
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
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-sm font-semibold tracking-tight text-[#f8fafc] truncate">
            AgentFlow
          </span>
          <span className="rounded border border-[rgba(148,163,184,0.2)] bg-[#131c31] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#94a3b8]">
            Studio
          </span>
        </div>
      ) : null}
    </div>
  );
}
