import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { ArrowUpRight, Info, X } from 'lucide-react';
import { Link, useInRouterContext } from 'react-router-dom';
import { cn } from '../../lib/cn';
import { getHelpTopic, type HelpTopic } from '../../lib/helpRegistry';

export interface InfoHelpProps {
  /** Key in `HELP_TOPICS` from `lib/helpRegistry.ts`. */
  topicId?: string;
  /** Optional override or standalone topic fields (if `topicId` is omitted). */
  topic?: Partial<HelpTopic> & Pick<HelpTopic, 'title' | 'shortSummary' | 'whatIsIt'>;
  /** Accessible button label override (defaults to `More information about <title>`). */
  ariaLabel?: string;
  /** Optional click callback before navigating to Guide. */
  showGuideLink?: boolean;
  className?: string;
}

interface PopoverCoords {
  top: number;
  left: number;
  placement: 'bottom' | 'top';
}

export function InfoHelp({
  topicId,
  topic: customTopic,
  ariaLabel,
  showGuideLink = true,
  className,
}: InfoHelpProps) {
  const resolvedTopic: HelpTopic | undefined = customTopic
    ? {
        id: customTopic.id ?? topicId ?? 'custom',
        category: customTopic.category ?? 'fundamentals',
        ...customTopic,
      }
    : topicId
      ? getHelpTopic(topicId)
      : undefined;

  const [hoverOpen, setHoverOpen] = useState(false);
  const inRouter = useInRouterContext();
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [coords, setCoords] = useState<PopoverCoords>({
    top: 0,
    left: 12,
    placement: 'bottom',
  });

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const lastPointerWasTouchRef = useRef(false);

  const tooltipId = useId();
  const dialogTitleId = useId();

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) {
      return;
    }
    const rect = trigger.getBoundingClientRect();
    const margin = 12;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
    const popEl = popoverRef.current;
    const popW = popEl ? popEl.offsetWidth : Math.min(340, vw - margin * 2);
    const popH = popEl ? popEl.offsetHeight : 240;

    const spaceBelow = vh - rect.bottom - margin;
    const spaceAbove = rect.top - margin;
    const placement: 'bottom' | 'top' =
      spaceBelow < popH && spaceAbove > spaceBelow ? 'top' : 'bottom';

    const rawTop =
      placement === 'bottom' ? rect.bottom + 8 : rect.top - popH - 8;
    const top = Math.max(margin, Math.min(rawTop, vh - popH - margin));

    const centeredLeft = rect.left + rect.width / 2 - popW / 2;
    const left = Math.max(margin, Math.min(centeredLeft, vw - popW - margin));

    setCoords({ top, left, placement });
  }, []);

  useLayoutEffect(() => {
    if (!popoverOpen) {
      return;
    }
    updatePosition();
  }, [popoverOpen, updatePosition]);

  useEffect(() => {
    if (!popoverOpen) {
      return;
    }

    const handlePointerDown = (event: MouseEvent | TouchEvent | PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (popoverRef.current?.contains(target)) return;
      setPopoverOpen(false);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setPopoverOpen(false);
        triggerRef.current?.focus();
      }
    };

    const handleViewportChange = () => updatePosition();

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown, { passive: true });
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleViewportChange);
    window.addEventListener('scroll', handleViewportChange, true);

    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleViewportChange);
      window.removeEventListener('scroll', handleViewportChange, true);
    };
  }, [popoverOpen, updatePosition]);

  if (!resolvedTopic) {
    return null;
  }

  const buttonLabel = ariaLabel ?? `Learn more about ${resolvedTopic.title}`;

  return (
    <span
      className={cn('relative inline-flex items-center align-middle', className)}
      onMouseEnter={() => {
        if (!lastPointerWasTouchRef.current && !popoverOpen) {
          setHoverOpen(true);
        }
      }}
      onMouseLeave={() => setHoverOpen(false)}
    >
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={popoverOpen}
        aria-haspopup="dialog"
        aria-describedby={!popoverOpen && hoverOpen ? tooltipId : undefined}
        onPointerDown={(event) => {
          lastPointerWasTouchRef.current = event.pointerType === 'touch';
        }}
        onFocus={() => {
          if (!lastPointerWasTouchRef.current && !popoverOpen) {
            setHoverOpen(true);
          }
        }}
        onBlur={() => setHoverOpen(false)}
        onClick={(event) => {
          event.stopPropagation();
          setHoverOpen(false);
          setPopoverOpen((prev) => !prev);
        }}
        className="inline-flex h-4 w-4 items-center justify-center rounded-full text-[#64748b] hover:text-[#cbd5e1] hover:bg-[rgba(148,163,184,0.12)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#818cf8] transition-colors cursor-pointer shrink-0"
      >
        <Info className="h-3.5 w-3.5" aria-hidden="true" />
        <span className="sr-only">{buttonLabel}</span>
      </button>

      {/* Lightweight hover/focus preview tooltip */}
      {!popoverOpen && hoverOpen ? (
        <span
          id={tooltipId}
          role="tooltip"
          className="pointer-events-none fixed sm:absolute bottom-full left-1/2 -translate-x-1/2 mb-2 z-40 hidden sm:block w-64 rounded-md border border-[rgba(148,163,184,0.28)] bg-[#131c31] px-2.5 py-2 text-left text-[11px] leading-relaxed text-[#e2e8f0] shadow-xl"
        >
          <span className="block font-semibold text-[#f8fafc] mb-0.5">
            {resolvedTopic.title}
          </span>
          <span className="block text-[#cbd5e1]">{resolvedTopic.shortSummary}</span>
          <span className="mt-1 block text-[10px] text-[#818cf8]">
            Click for detailed explanation
          </span>
        </span>
      ) : null}

      {/* Rich accessible click/tap popover rendered via portal to avoid clipping */}
      {popoverOpen && typeof document !== 'undefined'
        ? createPortal(
            <div
              ref={popoverRef}
              role="dialog"
              aria-modal="false"
              aria-labelledby={dialogTitleId}
              data-placement={coords.placement}
              style={{ top: `${coords.top}px`, left: `${coords.left}px` }}
              onClick={(event) => event.stopPropagation()}
              className="fixed z-50 w-[min(22rem,calc(100vw-24px))] max-h-[min(78vh,460px)] overflow-y-auto rounded-lg border border-[rgba(148,163,184,0.26)] bg-[#0f172a] p-3.5 text-xs text-[#e2e8f0] shadow-2xl space-y-2.5"
            >
              <div className="flex items-start justify-between gap-2 border-b border-[rgba(148,163,184,0.14)] pb-2">
                <div className="min-w-0 space-y-1">
                  <h4
                    id={dialogTitleId}
                    className="text-xs font-semibold text-[#f8fafc] leading-snug"
                  >
                    {resolvedTopic.title}
                  </h4>
                  {resolvedTopic.technicalTerm ? (
                    <code className="inline-block rounded bg-[#131c31] border border-[rgba(148,163,184,0.18)] px-1.5 py-0.5 font-mono text-[10px] text-[#94a3b8]">
                      {resolvedTopic.technicalTerm}
                    </code>
                  ) : null}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setPopoverOpen(false);
                    triggerRef.current?.focus();
                  }}
                  aria-label="Close help explanation"
                  className="rounded p-1 text-[#94a3b8] hover:bg-[rgba(148,163,184,0.12)] hover:text-[#f8fafc] cursor-pointer shrink-0"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>

              <div className="space-y-2 leading-relaxed">
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-[#818cf8]">
                    What is it?
                  </div>
                  <p className="mt-0.5 text-[#e2e8f0]">{resolvedTopic.whatIsIt}</p>
                </div>

                {resolvedTopic.howItWorks ? (
                  <div>
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-[#38bdf8]">
                      How it works
                    </div>
                    <p className="mt-0.5 text-[#cbd5e1]">{resolvedTopic.howItWorks}</p>
                  </div>
                ) : null}

                {resolvedTopic.example ? (
                  <div className="rounded border border-[rgba(148,163,184,0.14)] bg-[#131c31] px-2.5 py-2">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-[#10b981]">
                      Example
                    </div>
                    <p className="mt-0.5 text-[#e2e8f0]">{resolvedTopic.example}</p>
                  </div>
                ) : null}

                {resolvedTopic.limitsOrNotes ? (
                  <div className="rounded border border-[rgba(245,158,11,0.28)] bg-[rgba(245,158,11,0.08)] px-2.5 py-2 text-[11px] text-[#fde68a]">
                    {resolvedTopic.limitsOrNotes}
                  </div>
                ) : null}
              </div>

              {showGuideLink && topicId ? (
                <div className="pt-1.5 border-t border-[rgba(148,163,184,0.14)] flex justify-end">
                  {inRouter ? (
                    <Link
                      to={`/guide?topic=${encodeURIComponent(resolvedTopic.id)}`}
                      onClick={() => setPopoverOpen(false)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[#818cf8] hover:text-[#c7d2fe]"
                    >
                      <span>Open in Help &amp; Guide</span>
                      <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                    </Link>
                  ) : (
                    <a
                      href={`/guide?topic=${encodeURIComponent(resolvedTopic.id)}`}
                      onClick={() => setPopoverOpen(false)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[#818cf8] hover:text-[#c7d2fe]"
                    >
                      <span>Open in Help &amp; Guide</span>
                      <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                    </a>
                  )}
                </div>
              ) : null}
            </div>,
            document.body,
          )
        : null}
    </span>
  );
}
