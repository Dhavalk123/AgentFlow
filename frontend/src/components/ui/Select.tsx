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
          <label htmlFor={selectId} className="text-xs font-medium text-[#334155]">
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
            'w-full h-9 appearance-none rounded-lg bg-[#FFFFFF] border pl-3 pr-8 text-sm text-[#1E293B] motion-safe:transition-all duration-150 focus:outline-none focus:border-[#635BDB] focus:ring-2 focus:ring-[#635BDB]/18 disabled:opacity-50 disabled:cursor-not-allowed',
            error
              ? 'border-[#FDA4AF] focus:border-[#E11D48] focus:ring-[#E11D48]/18'
              : 'border-[#CBD5E1] hover:border-[#94A3B8]',
            className,
          )}
          {...props}
        >
          {placeholder ? (
            <option value="" className="bg-[#FFFFFF] text-[#64748B]">
              {placeholder}
            </option>
          ) : null}
          {options.map((opt) => (
            <option
              key={opt.value}
              value={opt.value}
              disabled={opt.disabled}
              className="bg-[#FFFFFF] text-[#1E293B]"
            >
              {opt.label}
            </option>
          ))}
        </select>
        <ChevronDown
          className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#64748B]"
          aria-hidden="true"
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
