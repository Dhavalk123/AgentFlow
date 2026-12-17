import type { HTMLAttributes } from 'react';
import { cn } from '../../lib/cn';

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  variant?: 'default' | 'elevated' | 'interactive';
}

export function Card({ variant = 'default', className, ...props }: CardProps) {
  return (
    <div
      className={cn(
        'rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF]',
        variant === 'elevated'
          ? 'shadow-[0_4px_14px_rgba(15,23,42,0.06),0_1px_3px_rgba(15,23,42,0.03)]'
          : 'shadow-[0_1px_2px_rgba(15,23,42,0.03)]',
        variant === 'interactive'
          ? 'motion-safe:transition-all duration-150 hover:border-[#C7D2FE] hover:shadow-[0_8px_22px_-8px_rgba(99,91,219,0.18)]'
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
        'flex flex-wrap items-start justify-between gap-3 px-4 py-3.5 border-b border-[#E2E8F0]',
        className,
      )}
      {...props}
    />
  );
}

export function CardTitle({ className, ...props }: HTMLAttributes<HTMLHeadingElement>) {
  return (
    <h2 className={cn('text-sm font-semibold text-[#1E293B] tracking-tight', className)} {...props} />
  );
}

export function CardDescription({ className, ...props }: HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn('text-xs text-[#64748B] mt-0.5 leading-relaxed', className)} {...props} />;
}

export function CardContent({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('p-4', className)} {...props} />;
}

export function CardFooter({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'flex items-center justify-between gap-3 px-4 py-3 border-t border-[#E2E8F0] bg-[#F8FAFC] rounded-b-2xl',
        className,
      )}
      {...props}
    />
  );
}
