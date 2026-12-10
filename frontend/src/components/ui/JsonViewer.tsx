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
        'rounded-lg border border-[rgba(148,163,184,0.18)] bg-[#0b1120] overflow-hidden',
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-[rgba(148,163,184,0.12)] bg-[#0f172a]">
        <span className="text-xs font-medium text-[#94a3b8] font-mono">
          {title ?? 'JSON Payload'}
        </span>
        <CopyButton value={formatted} label="Copy JSON" />
      </div>
      <pre
        className={cn(
          'p-3 text-xs font-mono text-[#cbd5e1] overflow-auto leading-relaxed',
          maxHeightClassName,
        )}
      >
        <code>{formatted}</code>
      </pre>
    </div>
  );
}
