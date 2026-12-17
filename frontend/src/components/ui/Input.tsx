import { useId } from 'react';
import type { InputHTMLAttributes, ReactNode } from 'react';
import { cn } from '../../lib/cn';
import { InfoHelp } from './InfoHelp';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  helpTopicId?: string;
  hint?: string;
  error?: string;
  leftAddon?: ReactNode;
  monospace?: boolean;
}

export function Input({
  label,
  helpTopicId,
  hint,
  error,
  leftAddon,
  monospace = false,
  className,
  id,
  ...props
}: InputProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const descriptionId = hint || error ? `${inputId}-desc` : undefined;

  return (
    <div className="flex flex-col gap-1.5">
      {label ? (
        <div className="flex items-center gap-1.5">
          <label htmlFor={inputId} className="text-xs font-medium text-[#334155]">
            {label}
          </label>
          {helpTopicId ? <InfoHelp topicId={helpTopicId} /> : null}
        </div>
      ) : null}

      <div
        className={cn(
          'flex items-center rounded-lg bg-[#FFFFFF] border motion-safe:transition-all duration-150 focus-within:border-[#635BDB] focus-within:ring-2 focus-within:ring-[#635BDB]/18',
          error
            ? 'border-[#FDA4AF] focus-within:border-[#E11D48] focus-within:ring-[#E11D48]/18'
            : 'border-[#CBD5E1] hover:border-[#94A3B8]',
        )}
      >
        {leftAddon ? (
          <span className="pl-3 text-[#64748B] flex items-center shrink-0">{leftAddon}</span>
        ) : null}
        <input
          id={inputId}
          aria-invalid={Boolean(error) || undefined}
          aria-describedby={descriptionId}
          className={cn(
            'w-full h-9 bg-transparent px-3 text-sm text-[#1E293B] placeholder:text-[#94A3B8] focus:outline-none disabled:opacity-50 disabled:cursor-not-allowed',
            leftAddon ? 'pl-2' : undefined,
            monospace ? 'font-mono text-xs' : undefined,
            className,
          )}
          {...props}
        />
      </div>

      {error ? (
        <p id={descriptionId} className="text-xs text-[#BE123C]">
          {error}
        </p>
      ) : hint ? (
        <p id={descriptionId} className="text-xs text-[#64748B]">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
