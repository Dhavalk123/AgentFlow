import { useId } from 'react';
import type { TextareaHTMLAttributes } from 'react';
import { cn } from '../../lib/cn';
import { InfoHelp } from './InfoHelp';

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
  helpTopicId?: string;
  hint?: string;
  error?: string;
  monospace?: boolean;
}

export function Textarea({
  label,
  helpTopicId,
  hint,
  error,
  monospace = false,
  className,
  id,
  rows = 4,
  ...props
}: TextareaProps) {
  const generatedId = useId();
  const textareaId = id ?? generatedId;
  const descriptionId = hint || error ? `${textareaId}-desc` : undefined;

  return (
    <div className="flex flex-col gap-1.5">
      {label ? (
        <div className="flex items-center gap-1.5">
          <label htmlFor={textareaId} className="text-xs font-medium text-[#cbd5e1]">
            {label}
          </label>
          {helpTopicId ? <InfoHelp topicId={helpTopicId} /> : null}
        </div>
      ) : null}

      <textarea
        id={textareaId}
        rows={rows}
        aria-invalid={Boolean(error) || undefined}
        aria-describedby={descriptionId}
        className={cn(
          'w-full rounded-md bg-[#0f172a] border px-3 py-2 text-sm text-[#e2e8f0] placeholder:text-[#64748b] transition-colors duration-150 focus:outline-none focus:border-[#818cf8] disabled:opacity-50 disabled:cursor-not-allowed',
          error
            ? 'border-[rgba(244,63,94,0.6)]'
            : 'border-[rgba(148,163,184,0.22)] hover:border-[rgba(148,163,184,0.34)]',
          monospace ? 'font-mono text-xs leading-relaxed' : undefined,
          className,
        )}
        {...props}
      />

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
