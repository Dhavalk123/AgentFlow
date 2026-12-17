import { cn } from '../../lib/cn';
import { CopyButton } from './CopyButton';

export interface JsonViewerProps {
  data: unknown;
  title?: string;
  maxHeightClassName?: string;
  className?: string;
}

export function JsonViewer({
  data,
  title,
  maxHeightClassName = 'max-h-80',
  className,
}: JsonViewerProps) {
  let formatted = '';
  try {
    formatted = JSON.stringify(data ?? null, null, 2);
  } catch {
    formatted = String(data);
  }

  return (
    <div
      className={cn(
        'rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] overflow-hidden',
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-[#E2E8F0] bg-[#F0F2F8]">
        <span className="text-xs font-medium text-[#475569] font-mono">
          {title ?? 'JSON Payload'}
        </span>
        <CopyButton value={formatted} label="Copy JSON" />
      </div>
      <pre
        className={cn(
          'p-3 text-xs font-mono text-[#1E293B] overflow-auto leading-relaxed',
          maxHeightClassName,
        )}
      >
        <code>{formatted}</code>
      </pre>
    </div>
  );
}
