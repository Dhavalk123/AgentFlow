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
import {
  getHelpTopic,
  getParentGuideTopic,
  type HelpTopic,
} from '../../lib/helpRegistry';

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

interface FloatingCoords {
  top: number;
  left: number;
  placement: 'bottom' | 'top';
}

const VIEWPORT_MARGIN = 12;
const TRIGGER_GAP = 8;

function computeFloatingCoords(
  rect: DOMRect,
  floatingWidth: number,
  floatingHeight: number,
  preferredPlacement: 'top' | 'bottom',
): FloatingCoords {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 768;

  const spaceAbove = rect.top - VIEWPORT_MARGIN;
  const spaceBelow = vh - rect.bottom - VIEWPORT_MARGIN;

  let placement: 'top' | 'bottom' = preferredPlacement;
  if (preferredPlacement === 'top') {
    if (spaceAbove < floatingHeight + TRIGGER_GAP && spaceBelow > spaceAbove) {
      placement = 'bottom';
    }
  } else if (spaceBelow < floatingHeight + TRIGGER_GAP && spaceAbove > spaceBelow) {
    placement = 'top';
  }

  const rawTop =
    placement === 'top'
      ? rect.top - floatingHeight - TRIGGER_GAP
      : rect.bottom + TRIGGER_GAP;
  const maxTop = Math.max(VIEWPORT_MARGIN, vh - floatingHeight - VIEWPORT_MARGIN);
  const top = Math.max(VIEWPORT_MARGIN, Math.min(rawTop, maxTop));

  const centeredLeft = rect.left + rect.width / 2 - floatingWidth / 2;
  const maxLeft = Math.max(VIEWPORT_MARGIN, vw - floatingWidth - VIEWPORT_MARGIN);
  const left = Math.max(VIEWPORT_MARGIN, Math.min(centeredLeft, maxLeft));

  return { top, left, placement };
}

function isRectOutsideViewport(rect: DOMRect): boolean {
  if (typeof window === 'undefined') return false;
  // Unmeasured synthetic/JSDOM rects default to all zeros; keep visible in tests
  if (rect.width === 0 && rect.height === 0 && rect.top === 0 && rect.left === 0) {
    return false;
  }
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  return rect.bottom <= 0 || rect.top >= vh || rect.right <= 0 || rect.left >= vw;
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

  const parentGuide = resolvedTopic ? getParentGuideTopic(resolvedTopic) : undefined;

  const [hoverOpen, setHoverOpen] = useState(false);
  const inRouter = useInRouterContext();
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [tooltipCoords, setTooltipCoords] = useState<FloatingCoords>({
    top: 0,
    left: 12,
    placement: 'top',
  });
  const [coords, setCoords] = useState<FloatingCoords>({
    top: 0,
    left: 12,
    placement: 'bottom',
  });

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const tooltipRef = useRef<HTMLSpanElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const lastPointerWasTouchRef = useRef(false);

  const tooltipId = useId();
  const dialogTitleId = useId();

  const updateTooltipPosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) {
      return;
    }
    const rect = trigger.getBoundingClientRect();
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
    const tipEl = tooltipRef.current;
    const tipW = tipEl?.offsetWidth || Math.min(256, vw - VIEWPORT_MARGIN * 2);
    const tipH = tipEl?.offsetHeight || 88;
    setTooltipCoords(computeFloatingCoords(rect, tipW, tipH, 'top'));
  }, []);

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) {
      return;
    }
    const rect = trigger.getBoundingClientRect();
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
    const popEl = popoverRef.current;
    const popW = popEl?.offsetWidth || Math.min(340, vw - VIEWPORT_MARGIN * 2);
    const popH = popEl?.offsetHeight || 240;
    setCoords(computeFloatingCoords(rect, popW, popH, 'bottom'));
  }, []);

  useLayoutEffect(() => {
    if (!hoverOpen || popoverOpen) {
      return;
    }
    updateTooltipPosition();
  }, [hoverOpen, popoverOpen, updateTooltipPosition]);

  useLayoutEffect(() => {
    if (!popoverOpen) {
      return;
    }
    updatePosition();
  }, [popoverOpen, updatePosition]);

  useEffect(() => {
    if (!hoverOpen || popoverOpen) {
      return;
    }

    const handleScroll = () => {
      const trigger = triggerRef.current;
      if (!trigger) {
        setHoverOpen(false);
        return;
      }
      if (isRectOutsideViewport(trigger.getBoundingClientRect())) {
        setHoverOpen(false);
        return;
      }
      updateTooltipPosition();
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setHoverOpen(false);
      }
    };

    window.addEventListener('resize', updateTooltipPosition);
    window.addEventListener('scroll', handleScroll, true);
    document.addEventListener('keydown', handleKeyDown);

    let observer: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => updateTooltipPosition());
      if (document.body) observer.observe(document.body);
      if (tooltipRef.current) observer.observe(tooltipRef.current);
      if (triggerRef.current) observer.observe(triggerRef.current);
    }

    return () => {
      window.removeEventListener('resize', updateTooltipPosition);
      window.removeEventListener('scroll', handleScroll, true);
      document.removeEventListener('keydown', handleKeyDown);
      observer?.disconnect();
    };
  }, [hoverOpen, popoverOpen, updateTooltipPosition]);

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

    let observer: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(handleViewportChange);
      if (document.body) observer.observe(document.body);
      if (popoverRef.current) observer.observe(popoverRef.current);
      if (triggerRef.current) observer.observe(triggerRef.current);
    }

    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleViewportChange);
      window.removeEventListener('scroll', handleViewportChange, true);
      observer?.disconnect();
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
        className="inline-flex h-4 w-4 items-center justify-center rounded-full text-[#64748B] hover:text-[#1E293B] hover:bg-[#F0F2F8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#635BDB] transition-colors cursor-pointer shrink-0"
      >
        <Info className="h-3.5 w-3.5" aria-hidden="true" />
        <span className="sr-only">{buttonLabel}</span>
      </button>

      {/* Lightweight hover/focus preview tooltip rendered via portal to avoid card overflow clipping */}
      {!popoverOpen && hoverOpen && typeof document !== 'undefined'
        ? createPortal(
            <span
              ref={tooltipRef}
              id={tooltipId}
              role="tooltip"
              data-placement={tooltipCoords.placement}
              style={{ top: `${tooltipCoords.top}px`, left: `${tooltipCoords.left}px` }}
              className="pointer-events-none fixed z-[60] hidden sm:block w-64 max-w-[calc(100vw-24px)] rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-2 text-left text-[11px] leading-relaxed text-[#475569] shadow-lg"
            >
              <span className="block font-semibold text-[#1E293B] mb-0.5">
                {resolvedTopic.title}
              </span>
              <span className="block text-[#475569]">{resolvedTopic.shortSummary}</span>
              <span className="mt-1 block text-[10px] font-medium text-[#635BDB]">
                Click for detailed explanation
              </span>
            </span>,
            document.body,
          )
        : null}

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
              className="fixed z-[60] w-[min(22rem,calc(100vw-24px))] max-h-[min(78vh,460px)] overflow-y-auto rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-3.5 text-xs text-[#334155] shadow-xl space-y-2.5"
            >
              <div className="flex items-start justify-between gap-2 border-b border-[#E2E8F0] pb-2">
                <div className="min-w-0 space-y-1">
                  <h4
                    id={dialogTitleId}
                    className="text-xs font-semibold text-[#1E293B] leading-snug"
                  >
                    {resolvedTopic.title}
                  </h4>
                  {resolvedTopic.technicalTerm ? (
                    <code className="inline-block rounded bg-[#F0F2F8] border border-[#E2E8F0] px-1.5 py-0.5 font-mono text-[10px] text-[#475569]">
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
                  className="rounded p-1 text-[#64748B] hover:bg-[#F0F2F8] hover:text-[#1E293B] cursor-pointer shrink-0"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>

              <div className="space-y-2 leading-relaxed">
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-[#635BDB]">
                    What is it?
                  </div>
                  <p className="mt-0.5 text-[#1E293B]">{resolvedTopic.whatIsIt}</p>
                </div>

                {resolvedTopic.howItWorks ? (
                  <div>
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-[#0284C7]">
                      How it works
                    </div>
                    <p className="mt-0.5 text-[#475569]">{resolvedTopic.howItWorks}</p>
                  </div>
                ) : null}

                {resolvedTopic.example ? (
                  <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-2">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-[#059669]">
                      Example
                    </div>
                    <p className="mt-0.5 text-[#334155]">{resolvedTopic.example}</p>
                  </div>
                ) : null}

                {resolvedTopic.limitsOrNotes ? (
                  <div className="rounded-lg border border-[#FED7AA] bg-[#FFEDD5]/70 px-2.5 py-2 text-[11px] text-[#9A3412]">
                    {resolvedTopic.limitsOrNotes}
                  </div>
                ) : null}
              </div>

              {showGuideLink && topicId ? (
                <div className="pt-1.5 border-t border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2">
                  {parentGuide && parentGuide.id !== resolvedTopic.id ? (
                    inRouter ? (
                      <Link
                        to={`/guide?topic=${encodeURIComponent(parentGuide.id)}`}
                        onClick={() => setPopoverOpen(false)}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[#475569] hover:text-[#1E293B]"
                      >
                        <span>Guide: {parentGuide.title}</span>
                      </Link>
                    ) : (
                      <a
                        href={`/guide?topic=${encodeURIComponent(parentGuide.id)}`}
                        onClick={() => setPopoverOpen(false)}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[#475569] hover:text-[#1E293B]"
                      >
                        <span>Guide: {parentGuide.title}</span>
                      </a>
                    )
                  ) : (
                    <span />
                  )}

                  {inRouter ? (
                    <Link
                      to={`/guide?topic=${encodeURIComponent(resolvedTopic.id)}`}
                      onClick={() => setPopoverOpen(false)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[#635BDB] hover:text-[#5145CD]"
                    >
                      <span>Open in Help &amp; Guide</span>
                      <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                    </Link>
                  ) : (
                    <a
                      href={`/guide?topic=${encodeURIComponent(resolvedTopic.id)}`}
                      onClick={() => setPopoverOpen(false)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[#635BDB] hover:text-[#5145CD]"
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
