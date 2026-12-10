import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { cn } from '../../lib/cn';

export interface CopyButtonProps {
  value: string;
  label?: string;
  size?: 'sm' | 'md';
  className?: string;
}

export function CopyButton({
  value,
  label = 'Copy',
  size = 'sm',
  className,
}: CopyButtonProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API unavailable in restricted browser contexts.
    }
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      aria-label={copied ? 'Copied to clipboard' : label}
      className={cn(
        'inline-flex items-center gap-1.5 rounded border border-[rgba(148,163,184,0.2)] bg-[#131c31] text-[#cbd5e1] hover:border-[rgba(148,163,184,0.36)] hover:text-[#f8fafc] transition-colors cursor-pointer',
        size === 'sm' ? 'h-7 px-2 text-xs' : 'h-8 px-2.5 text-xs',
        className,
      )}
    >
      {copied ? (
        <>
          <Check className="h-3.5 w-3.5 text-[#10b981]" aria-hidden="true" />
          <span className="text-[#6ee7b7]">Copied</span>
        </>
      ) : (
        <>
          <Copy className="h-3.5 w-3.5 text-[#94a3b8]" aria-hidden="true" />
          <span>{label}</span>
        </>
      )}
    </button>
  );
}
