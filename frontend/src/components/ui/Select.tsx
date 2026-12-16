import { useId } from 'react';
import type { SelectHTMLAttributes } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '../../lib/cn';
import { InfoHelp } from './InfoHelp';

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  helpTopicId?: string;
  hint?: string;
  error?: string;
  options: SelectOption[];
  placeholder?: string;
}

export function Select({
  label,
  helpTopicId,
  hint,
  error,
  options,
  placeholder,
  className,
  id,
  ...props
}: SelectProps) {
  const generatedId = useId();
  const selectId = id ?? generatedId;
  const descriptionId = hint || error ? `${selectId}-desc` : undefined;

  return (
    <div className="flex flex-col gap-1.5">
      {label ? (
        <div className="flex items-center gap-1.5">
          <label htmlFor={selectId} className="text-xs font-medium text-[#cbd5e1]">
            {label}
          </label>
          {helpTopicId ? <InfoHelp topicId={helpTopicId} /> : null}
        </div>
      ) : null}

      <div className="relative">
        <select
          id={selectId}
          aria-invalid={Boolean(error) || undefined}
          aria-describedby={descriptionId}
          className={cn(
            'w-full h-9 appearance-none rounded-md bg-[#0f172a] border pl-3 pr-8 text-sm text-[#e2e8f0] transition-colors duration-150 focus:outline-none focus:border-[#818cf8] disabled:opacity-50 disabled:cursor-not-allowed',
            error
              ? 'border-[rgba(244,63,94,0.6)]'
              : 'border-[rgba(148,163,184,0.22)] hover:border-[rgba(148,163,184,0.34)]',
            className,
          )}
          {...props}
        >
          {placeholder ? (
            <option value="" className="bg-[#0f172a] text-[#94a3b8]">
              {placeholder}
            </option>
          ) : null}
          {options.map((opt) => (
            <option
              key={opt.value}
              value={opt.value}
              disabled={opt.disabled}
              className="bg-[#0f172a] text-[#e2e8f0]"
            >
              {opt.label}
            </option>
          ))}
        </select>
        <ChevronDown
          className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#94a3b8]"
          aria-hidden="true"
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
