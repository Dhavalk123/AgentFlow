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
          <label htmlFor={textareaId} className="text-xs font-medium text-[#334155]">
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
          'w-full rounded-lg bg-[#FFFFFF] border px-3 py-2 text-sm text-[#1E293B] placeholder:text-[#94A3B8] motion-safe:transition-all duration-150 focus:outline-none focus:border-[#635BDB] focus:ring-2 focus:ring-[#635BDB]/18 disabled:opacity-50 disabled:cursor-not-allowed',
          error
            ? 'border-[#FDA4AF] focus:border-[#E11D48] focus:ring-[#E11D48]/18'
            : 'border-[#CBD5E1] hover:border-[#94A3B8]',
          monospace ? 'font-mono text-xs leading-relaxed' : undefined,
          className,
        )}
        {...props}
      />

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
