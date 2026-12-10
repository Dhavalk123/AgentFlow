import type { HTMLAttributes } from 'react';
import { cn } from '../../lib/cn';

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  variant?: 'default' | 'elevated' | 'interactive';
}

export function Card({ variant = 'default', className, ...props }: CardProps) {
  return (
    <div
      className={cn(
        'rounded-lg border border-[rgba(148,163,184,0.16)]',
        variant === 'elevated' ? 'bg-[#131c31]' : 'bg-[#0f172a]',
        variant === 'interactive'
          ? 'transition-colors duration-150 hover:border-[rgba(129,140,248,0.45)] hover:bg-[#131c31]'
          : undefined,
        className,
      )}
      {...props}
    />
  );
}

export function CardHeader({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'flex items-start justify-between gap-3 px-4 py-3.5 border-b border-[rgba(148,163,184,0.12)]',
        className,
      )}
      {...props}
    />
  );
}

export function CardTitle({ className, ...props }: HTMLAttributes<HTMLHeadingElement>) {
  return (
    <h2 className={cn('text-sm font-semibold text-[#f1f5f9] tracking-tight', className)} {...props} />
  );
}

export function CardDescription({ className, ...props }: HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn('text-xs text-[#94a3b8] mt-0.5', className)} {...props} />;
}

export function CardContent({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('p-4', className)} {...props} />;
}

export function CardFooter({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'flex items-center justify-between gap-3 px-4 py-3 border-t border-[rgba(148,163,184,0.12)] bg-[#0b1120]/40 rounded-b-lg',
        className,
      )}
      {...props}
    />
  );
}
