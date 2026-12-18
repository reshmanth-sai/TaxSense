import React, { useEffect, useRef } from 'react';

const openDialogStack: symbol[] = [];

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'summary',
  'iframe',
  '[tabindex]:not([tabindex="-1"])',
  '[contenteditable="true"]',
  '[contenteditable=""]',
].join(', ');

export interface StageKeyTargetLike {
  tagName?: string;
  isContentEditable?: boolean;
  getAttribute?: (name: string) => string | null;
}

export interface StageKeyEventLike {
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  target?: StageKeyTargetLike | EventTarget | null;
}

/**
 * Pure initial-focus index helper when opening a dialog/drawer.
 * Returns the index of the first candidate with `autofocus: true`,
 * else `0` when candidates exist, else `-1` when empty.
 */
export function pickInitialFocus(
  candidates: Array<{ autofocus: boolean }>
): number {
  if (candidates.length === 0) return -1;
  const idx = candidates.findIndex((candidate) => candidate.autofocus);
  return idx !== -1 ? idx : 0;
}

/**
 * Pure focus-cycling index helper for modal/drawer Tab navigation.
 * Wraps at both ends; when nothing inside is focused (`current === -1`),
 * Tab enters at `0` and Shift+Tab enters at `count - 1`. Returns `-1` when empty.
 */
export function nextFocusIndex(
  count: number,
  current: number,
  shift: boolean
): number {
  if (count <= 0) return -1;
  if (current < 0 || current >= count) {
    return shift ? count - 1 : 0;
  }
  return shift ? (current - 1 + count) % count : (current + 1) % count;
}

/**
 * Pure guard for global single-key stage shortcuts (1-7).
 * Ignores events when a modal dialog is open, modifier keys are held,
 * or the target is an editable form control / contentEditable element.
 */
export function shouldHandleStageKey(
  event: StageKeyEventLike,
  dialogOpen: boolean
): boolean {
  if (dialogOpen) return false;
  if (event.metaKey || event.ctrlKey || event.altKey) return false;

  const target = event.target as StageKeyTargetLike | null | undefined;
  if (target) {
    const tagName =
      typeof target.tagName === 'string' ? target.tagName.toUpperCase() : '';
    if (tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT') {
      return false;
    }
    if (target.isContentEditable) {
      return false;
    }
    if (target.isContentEditable === undefined) {
      const contentEditableAttr = target.getAttribute?.('contenteditable');
      if (
        contentEditableAttr === '' ||
        contentEditableAttr === 'true' ||
        contentEditableAttr === 'plaintext-only'
      ) {
        return false;
      }
    }
  }

  return true;
}

function isElementVisible(el: HTMLElement, boundary: HTMLElement): boolean {
  let cur: HTMLElement | null = el;
  while (cur && cur !== boundary) {
    if (cur.hasAttribute('hidden') || cur.hasAttribute('inert')) return false;
    const style = window.getComputedStyle(cur);
    if (
      style.display === 'none' ||
      style.visibility === 'hidden' ||
      style.visibility === 'collapse'
    ) {
      return false;
    }
    cur = cur.parentElement;
  }
  if (boundary.hasAttribute('hidden') || boundary.hasAttribute('inert')) {
    return false;
  }
  const boundaryStyle = window.getComputedStyle(boundary);
  if (
    boundaryStyle.display === 'none' ||
    boundaryStyle.visibility === 'hidden' ||
    boundaryStyle.visibility === 'collapse'
  ) {
    return false;
  }
  return true;
}

function getFocusableElements(panel: HTMLElement): HTMLElement[] {
  const candidates = Array.from(
    panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
  );
  return candidates.filter((el) => {
    if ((el as HTMLButtonElement).disabled) return false;
    if (el.tagName === 'INPUT' && (el as HTMLInputElement).type === 'hidden') {
      return false;
    }
    const tabIdxAttr = el.getAttribute('tabindex');
    if (tabIdxAttr !== null) {
      const parsed = Number.parseInt(tabIdxAttr, 10);
      if (!Number.isNaN(parsed) && parsed < 0) return false;
    }
    return isElementVisible(el, panel);
  });
}

/**
 * Provides modal/drawer keyboard accessibility:
 * - Moves focus into the panel on open (first [data-autofocus] element, else first focusable child, or panel with tabIndex -1)
 * - Traps Tab / Shift+Tab within the panel
 * - Closes via Escape
 * - Restores focus to the previously focused element on close (or <main> if disconnected)
 */
export function useDialog<T extends HTMLElement = HTMLDivElement>(
  isOpen: boolean,
  onClose: () => void
): React.RefObject<T | null> {
  const panelRef = useRef<T | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const panel = panelRef.current;
    if (!panel) return;

    const token = Symbol('dialog');
    openDialogStack.push(token);

    const active = document.activeElement;
    if (active instanceof HTMLElement && !panel.contains(active)) {
      previousFocusRef.current = active;
    } else if (!(active instanceof HTMLElement)) {
      previousFocusRef.current = null;
    }

    let addedTabIndex = false;
    const focusable = getFocusableElements(panel);
    const initialIdx = pickInitialFocus(
      focusable.map((el) => ({
        autofocus:
          el.hasAttribute('data-autofocus') &&
          el.getAttribute('data-autofocus') !== 'false',
      }))
    );
    if (initialIdx >= 0 && initialIdx < focusable.length) {
      focusable[initialIdx].focus();
    } else {
      if (!panel.hasAttribute('tabindex')) {
        panel.setAttribute('tabindex', '-1');
        addedTabIndex = true;
      }
      panel.focus();
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (openDialogStack[openDialogStack.length - 1] !== token) return;

      if (e.key === 'Escape') {
        if (e.isComposing || e.defaultPrevented) return;
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
        return;
      }

      if (e.key === 'Tab') {
        const currentFocusable = getFocusableElements(panel);
        if (currentFocusable.length === 0) {
          e.preventDefault();
          if (!panel.hasAttribute('tabindex')) {
            panel.setAttribute('tabindex', '-1');
            addedTabIndex = true;
          }
          panel.focus();
          return;
        }

        const currentActive = document.activeElement;
        const currentIndex =
          currentActive instanceof HTMLElement
            ? currentFocusable.indexOf(currentActive)
            : -1;
        const nextIdx = nextFocusIndex(
          currentFocusable.length,
          currentIndex,
          e.shiftKey
        );
        if (nextIdx >= 0 && nextIdx < currentFocusable.length) {
          e.preventDefault();
          currentFocusable[nextIdx].focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      const stackIdx = openDialogStack.indexOf(token);
      if (stackIdx !== -1) {
        openDialogStack.splice(stackIdx, 1);
      }
      if (addedTabIndex) {
        panel.removeAttribute('tabindex');
      }
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && prev.isConnected && typeof prev.focus === 'function') {
        prev.focus();
      } else if (prev && !prev.isConnected) {
        const main = document.querySelector('main');
        if (main instanceof HTMLElement) {
          if (!main.hasAttribute('tabindex')) {
            main.tabIndex = -1;
          }
          main.focus();
        }
      }
    };
  }, [isOpen]);

  return panelRef;
}
