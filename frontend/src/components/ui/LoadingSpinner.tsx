import { Loader2 } from 'lucide-react';
import { cn } from '../../lib/cn';

export interface LoadingSpinnerProps {
  size?: 'sm' | 'md' | 'lg';
  label?: string;
  className?: string;
}

const SIZE_MAP = {
  sm: 'h-4 w-4',
  md: 'h-5 w-5',
  lg: 'h-7 w-7',
};

export function LoadingSpinner({
  size = 'md',
  label = 'Loading',
  className,
}: LoadingSpinnerProps) {
  return (
    <span
      role="status"
      aria-label={label}
      className={cn('inline-flex items-center gap-2 text-[#94a3b8]', className)}
    >
      <Loader2 className={cn('animate-spin text-[#818cf8]', SIZE_MAP[size])} aria-hidden="true" />
      <span className="sr-only">{label}</span>
    </span>
  );
}
