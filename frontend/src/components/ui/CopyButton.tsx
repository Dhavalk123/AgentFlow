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
        'inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] text-[#475569] hover:border-[#CBD5E1] hover:bg-[#F0F2F8] hover:text-[#1E293B] shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-colors cursor-pointer',
        size === 'sm' ? 'h-7 px-2 text-xs' : 'h-8 px-2.5 text-xs',
        className,
      )}
    >
      {copied ? (
        <>
          <Check className="h-3.5 w-3.5 text-[#059669]" aria-hidden="true" />
          <span className="text-[#065F46] font-medium">Copied</span>
        </>
      ) : (
        <>
          <Copy className="h-3.5 w-3.5 text-[#64748B]" aria-hidden="true" />
          <span>{label}</span>
        </>
      )}
    </button>
  );
}
