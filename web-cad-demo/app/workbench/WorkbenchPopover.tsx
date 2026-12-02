"use client";

import { useLayoutEffect, useRef, type KeyboardEvent, type ReactNode, type RefObject } from "react";

type Position = { x: number; y: number };
type Anchor = Position | RefObject<HTMLElement | null>;

// Some browsers dispatch contextmenu on pointerdown. Opening a native auto
// popover during that press would light-dismiss it again on pointerup.
export function afterWorkbenchContextPress(event: MouseEvent, open: () => void) {
  if (!(event.buttons & 2)) {
    open();
    return;
  }
  const target = event.target;
  const pending = new AbortController();
  const cancel = () => pending.abort();
  const options = { capture: true, signal: pending.signal };
  window.addEventListener("pointerup", release => {
    if (release.button !== 2) return;
    cancel();
    requestAnimationFrame(() => {
      if (target instanceof Node && target.isConnected) open();
    });
  }, options);
  window.addEventListener("pointercancel", cancel, options);
  window.addEventListener("blur", cancel, options);
}

export function useWorkbenchPopover(
  open: boolean,
  anchor: Anchor,
  onDismiss: () => void,
  focus?: (popup: HTMLDivElement) => void,
) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const popup = ref.current;
    if (!open || !popup) return;
    const source = "current" in anchor ? anchor.current : null;
    const viewport = window.visualViewport;
    if (!popup.matches(":popover-open")) {
      source?.focus({ preventScroll: true });
      popup.showPopover();
    }
    const place = () => {
      const gap = 4;
      const left = (viewport?.offsetLeft ?? 0) + gap;
      const top = (viewport?.offsetTop ?? 0) + gap;
      const right = left + (viewport?.width ?? document.documentElement.clientWidth) - gap * 2;
      const bottom = top + (viewport?.height ?? document.documentElement.clientHeight) - gap * 2;
      const rect = source?.getBoundingClientRect();
      if (rect && (rect.bottom <= top || rect.top >= bottom || rect.right <= left || rect.left >= right)) {
        popup.hidePopover();
        return;
      }
      popup.style.setProperty("--popover-width", `${right - left}px`);
      popup.style.setProperty("--popover-height", `${bottom - top}px`);
      const width = popup.offsetWidth;
      const height = popup.offsetHeight;
      const x = rect ? rect.right - width : "x" in anchor ? anchor.x : left;
      let y = "y" in anchor ? anchor.y : top;
      if (rect) {
        const below = Math.max(0, bottom - rect.bottom - gap);
        const above = Math.max(0, rect.top - top - gap);
        const placeBelow = height <= below || below >= above;
        popup.style.setProperty("--popover-height", `${placeBelow ? below : above}px`);
        y = placeBelow ? rect.bottom + gap : rect.top - gap - popup.offsetHeight;
      }
      popup.style.left = `${Math.max(left, Math.min(x, right - width))}px`;
      popup.style.top = `${Math.max(top, Math.min(y, bottom - popup.offsetHeight))}px`;
    };
    place();
    if (popup.matches(":popover-open")) focus?.(popup);
    const update = (event?: Event) => {
      if (!popup.matches(":popover-open")) return;
      if (event?.target instanceof Node && popup.contains(event.target)) return;
      if (source) place();
      else popup.hidePopover();
    };
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    if (!source) window.addEventListener("wheel", update, { passive: true });
    viewport?.addEventListener("resize", update);
    viewport?.addEventListener("scroll", update);
    const observer = source ? new ResizeObserver(() => update()) : null;
    if (source) {
      observer?.observe(source);
      observer?.observe(popup);
      const layout = source.closest("[data-popover-layout]");
      if (layout) observer?.observe(layout);
    }
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
      if (!source) window.removeEventListener("wheel", update);
      viewport?.removeEventListener("resize", update);
      viewport?.removeEventListener("scroll", update);
      if (popup.matches(":popover-open")) popup.hidePopover();
    };
  }, [anchor, focus, open]);

  function onEscape(event: KeyboardEvent) {
    if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing || !ref.current?.matches(":popover-open")) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    ref.current.hidePopover();
    if ("current" in anchor) anchor.current?.focus({ preventScroll: true });
    onDismiss();
  }

  return {
    popupProps: {
      ref,
      popover: "auto" as const,
      onToggle: () => {
        if (!ref.current?.matches(":popover-open")) onDismiss();
      },
    },
    onEscape,
  };
}

const focusFirst = (popup: HTMLDivElement) =>
  (popup.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? popup).focus({ preventScroll: true });

export function WorkbenchContextMenu({ label, point, onClose, restoreFocus, children, className }: {
  label: string;
  point: Position;
  onClose: () => void;
  restoreFocus: () => void;
  children: ReactNode;
  className: string;
}) {
  const { popupProps } = useWorkbenchPopover(true, point, onClose, focusFirst);
  return <div {...popupProps} className={`workbench-popover workbench-context-menu ${className}`} role="menu" tabIndex={-1} aria-label={label}
    onContextMenu={event => { event.preventDefault(); event.stopPropagation(); }}
    onKeyDown={event => {
      if (event.nativeEvent.isComposing || event.defaultPrevented) return;
      if (event.key === "Tab" || event.key === "Escape") {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          if (event.repeat) return;
        }
        if (event.currentTarget.matches(":popover-open")) event.currentTarget.hidePopover();
        restoreFocus();
        onClose();
        return;
      }
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)'));
      if (!items.length) return;
      const current = items.indexOf(document.activeElement as HTMLElement);
      const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 :
        event.key === "ArrowDown" ? (current + 1) % items.length : (current <= 0 ? items.length : current) - 1;
      items[next]?.focus();
    }}>
    {children}
  </div>;
}
