import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

interface ActionMenuPopoverProps {
  open: boolean;
  onOpenChange: (next: boolean) => void;
  trigger: React.ReactNode;
  triggerAriaLabel: string;
  triggerClassName?: string;
  sheetTitle?: string;
  widthPx?: number;
  preferredPlacement?: 'bottom' | 'top';
  disabled?: boolean;
  menuClassName?: string;
  children: React.ReactNode;
}

interface PopoverPosition {
  top: number;
  left: number;
  width: number;
  placement: 'bottom' | 'top';
  ready: boolean;
}

const EDGE_PAD = 8;
const TRIGGER_GAP = 6;
const MOBILE_BREAKPOINT = 640;

export function ActionMenuPopover({
  open,
  onOpenChange,
  trigger,
  triggerAriaLabel,
  triggerClassName = 'inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 hover:border-[#E9A426] cursor-pointer',
  sheetTitle = 'অ্যাকশন নির্বাচন করুন',
  widthPx = 192,
  preferredPlacement = 'bottom',
  disabled = false,
  menuClassName = 'border-[#0E6B5C]/20 dark:border-[#FAF6F0]/16',
  children,
}: ActionMenuPopoverProps) {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < MOBILE_BREAKPOINT : false,
  );
  const [position, setPosition] = useState<PopoverPosition>({
    top: 0,
    left: 0,
    width: widthPx,
    placement: preferredPlacement,
    ready: false,
  });

  const updatePosition = useCallback(() => {
    const btn = triggerRef.current;
    if (!btn || typeof window === 'undefined') return;

    const mobile = window.innerWidth < MOBILE_BREAKPOINT;
    setIsMobile(mobile);
    if (mobile) {
      setPosition((prev) => (prev.ready ? prev : { ...prev, ready: true }));
      return;
    }

    const rect = btn.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    // Close if trigger scrolled completely out of viewport
    if (rect.bottom < 0 || rect.top > vh || rect.right < 0 || rect.left > vw) {
      onOpenChange(false);
      return;
    }

    const menuEl = menuRef.current;
    const measuredHeight = menuEl ? menuEl.getBoundingClientRect().height : 168;
    const menuWidth = Math.min(widthPx, vw - EDGE_PAD * 2);
    const menuHeight = Math.min(measuredHeight || 168, vh - EDGE_PAD * 2);

    const spaceBelow = vh - rect.bottom - TRIGGER_GAP - EDGE_PAD;
    const spaceAbove = rect.top - TRIGGER_GAP - EDGE_PAD;

    let openUp: boolean;
    if (preferredPlacement === 'top') {
      openUp = spaceAbove >= menuHeight || spaceAbove >= spaceBelow;
    } else {
      openUp = spaceBelow < menuHeight && spaceAbove > spaceBelow;
    }

    let top = openUp ? rect.top - TRIGGER_GAP - menuHeight : rect.bottom + TRIGGER_GAP;
    if (top < EDGE_PAD) top = EDGE_PAD;
    if (top + menuHeight > vh - EDGE_PAD) {
      top = Math.max(EDGE_PAD, vh - EDGE_PAD - menuHeight);
    }

    let left = rect.right - menuWidth;
    if (left < EDGE_PAD) left = EDGE_PAD;
    if (left + menuWidth > vw - EDGE_PAD) {
      left = Math.max(EDGE_PAD, vw - EDGE_PAD - menuWidth);
    }

    setPosition({
      top: Math.round(top),
      left: Math.round(left),
      width: Math.round(menuWidth),
      placement: openUp ? 'top' : 'bottom',
      ready: true,
    });
  }, [onOpenChange, preferredPlacement, widthPx]);

  useLayoutEffect(() => {
    if (!open) {
      setPosition((prev) => ({ ...prev, ready: false }));
      return;
    }
    updatePosition();
    const raf = window.requestAnimationFrame(() => updatePosition());
    return () => window.cancelAnimationFrame(raf);
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      onOpenChange(false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onOpenChange(false);
        triggerRef.current?.focus();
      }
    };

    const handleScrollOrResize = (e: Event) => {
      if (e.type === 'scroll' && menuRef.current && e.target instanceof Node) {
        if (menuRef.current.contains(e.target)) return;
      }
      updatePosition();
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('resize', handleScrollOrResize);
    window.addEventListener('scroll', handleScrollOrResize, true);

    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('scroll', handleScrollOrResize, true);
    };
  }, [open, onOpenChange, updatePosition]);

  const portalContent =
    open && typeof document !== 'undefined'
      ? createPortal(
          isMobile ? (
            <div
              className="fixed inset-0 z-[120] flex items-end justify-center bg-black/50 backdrop-blur-[2px]"
              onClick={(e) => {
                e.stopPropagation();
                onOpenChange(false);
              }}
            >
              <div
                ref={menuRef}
                role="menu"
                aria-label={triggerAriaLabel}
                onClick={(e) => e.stopPropagation()}
                className={`w-full rounded-t-3xl border-t border-x ${menuClassName} bg-[#FAF6F0] dark:bg-[#0A2E27] shadow-2xl px-3 pt-2.5 pb-[max(1rem,env(safe-area-inset-bottom))] space-y-1.5`}
              >
                <div className="mx-auto mb-1.5 h-1.5 w-10 rounded-full bg-[#0E6B5C]/25 dark:bg-[#FAF6F0]/25" />
                <div className="flex items-center justify-between gap-2 px-2 pb-1.5 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/12">
                  <p className="text-xs font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
                    {sheetTitle}
                  </p>
                  <button
                    type="button"
                    onClick={() => onOpenChange(false)}
                    aria-label="মেনু বন্ধ করুন"
                    className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/16 text-[#355952] dark:text-[#B9CFC9] cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="text-sm space-y-1 max-h-[60vh] overflow-y-auto">{children}</div>
                <button
                  type="button"
                  onClick={() => onOpenChange(false)}
                  className="mt-1 w-full rounded-2xl border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/16 py-2.5 text-xs font-bold text-[#355952] dark:text-[#B9CFC9] hover:bg-[#0E6B5C]/8 dark:hover:bg-[#FAF6F0]/8 cursor-pointer"
                >
                  বাতিল
                </button>
              </div>
            </div>
          ) : (
            <div
              ref={menuRef}
              role="menu"
              aria-label={triggerAriaLabel}
              onClick={(e) => e.stopPropagation()}
              style={{
                top: position.top,
                left: position.left,
                width: position.width,
                visibility: position.ready ? 'visible' : 'hidden',
              }}
              data-placement={position.placement}
              className={`fixed z-[120] rounded-xl border ${menuClassName} bg-[#FAF6F0] dark:bg-[#0A2E27] shadow-[0_16px_40px_-8px_rgba(6,35,30,0.34)] dark:shadow-[0_18px_44px_-8px_rgba(0,0,0,0.68)] p-1.5 text-left text-xs space-y-0.5 max-h-[calc(100vh-16px)] overflow-y-auto`}
            >
              {children}
            </div>
          ),
          document.body,
        )
      : null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={triggerAriaLabel}
        onClick={(e) => {
          e.stopPropagation();
          if (!disabled) {
            onOpenChange(!open);
          }
        }}
        className={triggerClassName}
      >
        {trigger}
      </button>
      {portalContent}
    </>
  );
}
