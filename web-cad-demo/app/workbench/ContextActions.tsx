"use client";

import { useRef, useState, type ReactNode } from "react";
import { StudioIcon } from "./StudioIcon";
import { afterWorkbenchContextPress, WorkbenchContextMenu } from "./WorkbenchPopover";

export type TreeAction = { label: string; run: () => void | Promise<unknown>; disabled?: boolean; reason?: string; danger?: boolean };

/** Shared mouse and keyboard context actions for both workbench trees. */
export function ContextActions({ label, actions, children, className = "" }: { label: string; actions: TreeAction[]; children: ReactNode; className?: string }) {
  const [position, setPosition] = useState<{ x: number; y: number } | null>(null);
  const row = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const open = (x: number, y: number) => {
    const focused = document.activeElement;
    returnFocus.current = focused instanceof HTMLElement && row.current?.contains(focused) ? focused : trigger.current;
    setPosition({ x, y });
  };
  const restoreFocus = () => returnFocus.current?.focus({ preventScroll: true });
  const close = () => setPosition(null);
  return <div ref={row} className={`managed-tree-row ${className}`} onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); const { clientX, clientY, nativeEvent } = event; afterWorkbenchContextPress(nativeEvent, () => open(clientX, clientY)); }} onKeyDown={(event) => {
    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) { event.preventDefault(); event.stopPropagation(); const rect = row.current!.getBoundingClientRect(); open(rect.left + 24, rect.bottom); }
  }}>
    {children}
    <button ref={trigger} type="button" className="tree-more" aria-label={`${label}操作`} aria-haspopup="menu" aria-expanded={Boolean(position)} onClick={(event) => { event.stopPropagation(); const rect = event.currentTarget.getBoundingClientRect(); if (position) close(); else open(rect.left, rect.bottom); }}><StudioIcon name="dots" size={14} /></button>
    {position && <WorkbenchContextMenu className="tree-context-menu" label={`${label}操作`} point={position} onClose={close} restoreFocus={restoreFocus}>
      {actions.map((action, index) => <button type="button" role="menuitem" tabIndex={-1} key={`${action.label}-${index}`} disabled={action.disabled} title={action.reason} className={action.danger ? "danger" : ""} onClick={() => { close(); restoreFocus(); void action.run(); }}>{action.label}{action.disabled && action.reason && <small>{action.reason}</small>}</button>)}
    </WorkbenchContextMenu>}
  </div>;
}

export function MeshIcon() {
  return <svg width="16" height="16" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true"><path d="M2 2h14v14H2zM2 6.67h14M2 11.33h14M6.67 2v14M11.33 2v14" /></svg>;
}

export function EyeIcon({ hidden = false }: { hidden?: boolean }) {
  return <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true"><path d="M1 10s3-6 9-6 9 6 9 6-3 6-9 6-9-6-9-6Z" /><circle cx="10" cy="10" r="2.5" />{hidden && <path d="m2 2 16 16" />}</svg>;
}
