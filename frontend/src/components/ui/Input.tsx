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
          <label htmlFor={inputId} className="text-xs font-medium text-[#cbd5e1]">
            {label}
          </label>
          {helpTopicId ? <InfoHelp topicId={helpTopicId} /> : null}
        </div>
      ) : null}

      <div
        className={cn(
          'flex items-center rounded-md bg-[#0f172a] border transition-colors duration-150 focus-within:border-[#818cf8]',
          error
            ? 'border-[rgba(244,63,94,0.6)]'
            : 'border-[rgba(148,163,184,0.22)] hover:border-[rgba(148,163,184,0.34)]',
        )}
      >
        {leftAddon ? (
          <span className="pl-3 text-[#94a3b8] flex items-center shrink-0">{leftAddon}</span>
        ) : null}
        <input
          id={inputId}
          aria-invalid={Boolean(error) || undefined}
          aria-describedby={descriptionId}
          className={cn(
            'w-full h-9 bg-transparent px-3 text-sm text-[#e2e8f0] placeholder:text-[#64748b] focus:outline-none disabled:opacity-50 disabled:cursor-not-allowed',
            leftAddon ? 'pl-2' : undefined,
            monospace ? 'font-mono text-xs' : undefined,
            className,
          )}
          {...props}
        />
      </div>

      {error ? (
        <p id={descriptionId} className="text-xs text-[#fda4af]">
          {error}
        </p>
      ) : hint ? (
        <p id={descriptionId} className="text-xs text-[#94a3b8]">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
