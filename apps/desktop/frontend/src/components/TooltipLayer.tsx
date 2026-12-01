import { useEffect } from 'react';

/**
 * App-wide tooltip that replaces the browser's native `title` bubble.
 *
 * Components keep writing a plain `title="..."`. While an element is hovered (or keyboard
 * focused) the layer moves that text to `data-ot-tip`, so the native bubble never shows, and
 * draws one shared themed bubble instead. On hide the `title` goes back, so the DOM matches
 * what React rendered again: a title React later changes or removes never leaves a stale tip.
 *
 * It is a single DOM node driven imperatively: hovering never re-renders React, and the
 * animation is limited to opacity + transform (compositor only).
 */

const SHOW_DELAY_MS = 380;
/** Moving between controls within this time after a tooltip closed shows the next one at once. */
const WARM_WINDOW_MS = 350;
const GAP_PX = 8;
const EDGE_PX = 8;

const TIP_ATTR = 'data-ot-tip';
/** Marks an `aria-label` the layer added (icon-only controls keep an accessible name). */
const ARIA_ATTR = 'data-ot-tip-aria';

/** Element under `node` that carries a tooltip text, moving a native `title` to `data-ot-tip`. */
function tipTarget(node: EventTarget | null): { el: HTMLElement; text: string } | null {
  if (!(node instanceof Element)) return null;
  const el = node.closest<HTMLElement>(`[title], [${TIP_ATTR}]`);
  if (!el || el.closest('[data-ot-no-tip]')) return null;
  const title = el.getAttribute('title');
  if (title !== null) {
    el.removeAttribute('title');
    if (title.trim()) el.setAttribute(TIP_ATTR, title);
    else el.removeAttribute(TIP_ATTR);
    const hasName = el.hasAttribute('aria-label') && !el.hasAttribute(ARIA_ATTR);
    if (!hasName && !el.textContent?.trim()) {
      el.setAttribute('aria-label', title);
      el.setAttribute(ARIA_ATTR, '');
    }
  }
  const text = el.getAttribute(TIP_ATTR)?.trim() || '';
  return text ? { el, text } : null;
}

/** Puts back the `title` (and drops the added `aria-label`) once the tooltip is done with `el`. */
function restoreTitle(el: HTMLElement): void {
  const text = el.getAttribute(TIP_ATTR);
  el.removeAttribute(TIP_ATTR);
  // React may have written a new title meanwhile: that one wins.
  if (text !== null && !el.hasAttribute('title')) el.setAttribute('title', text);
  if (el.hasAttribute(ARIA_ATTR)) {
    el.removeAttribute('aria-label');
    el.removeAttribute(ARIA_ATTR);
  }
}

export function TooltipLayer() {
  useEffect(() => {
    const tip = document.createElement('div');
    tip.className = 'ot-tooltip';
    tip.setAttribute('role', 'tooltip');
    tip.setAttribute('aria-hidden', 'true');
    document.body.appendChild(tip);

    let current: HTMLElement | null = null;
    let showTimer: ReturnType<typeof setTimeout> | null = null;
    let lastHiddenAt = 0;
    let visible = false;

    const place = (el: HTMLElement) => {
      const r = el.getBoundingClientRect();
      const tw = tip.offsetWidth;
      const th = tip.offsetHeight;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      // Above by default; below when there is no room (title bar, top nav).
      let top = r.top - th - GAP_PX;
      let side: 'top' | 'bottom' = 'top';
      if (top < EDGE_PX) {
        top = r.bottom + GAP_PX;
        side = 'bottom';
      }
      top = Math.min(Math.max(EDGE_PX, top), vh - th - EDGE_PX);
      const left = Math.min(Math.max(EDGE_PX, r.left + r.width / 2 - tw / 2), vw - tw - EDGE_PX);
      // Position with left/top (once per show); `transform` stays free for the entry animation.
      tip.style.left = `${Math.round(left)}px`;
      tip.style.top = `${Math.round(top)}px`;
      tip.dataset.side = side;
    };

    const show = (el: HTMLElement, text: string) => {
      tip.textContent = text;
      // Follow the theme of the hovered subtree (the player forces dark inside a light app).
      const theme = el.closest('[data-theme]')?.getAttribute('data-theme');
      if (theme) tip.setAttribute('data-theme', theme);
      else tip.removeAttribute('data-theme');
      tip.classList.remove('is-visible');
      place(el);
      // Next frame: start the fade from the placed position.
      requestAnimationFrame(() => {
        if (current === el) tip.classList.add('is-visible');
      });
      visible = true;
    };

    const hide = () => {
      if (showTimer) {
        clearTimeout(showTimer);
        showTimer = null;
      }
      if (visible) lastHiddenAt = performance.now();
      visible = false;
      if (current) restoreTitle(current);
      current = null;
      tip.classList.remove('is-visible');
    };

    const schedule = (el: HTMLElement, text: string) => {
      if (current === el) return;
      hide();
      current = el;
      const warm = performance.now() - lastHiddenAt < WARM_WINDOW_MS;
      if (warm) {
        show(el, text);
      } else {
        showTimer = setTimeout(() => {
          showTimer = null;
          if (current === el && el.isConnected) show(el, text);
        }, SHOW_DELAY_MS);
      }
    };

    const onOver = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      const hit = tipTarget(e.target);
      if (hit) schedule(hit.el, hit.text);
      else if (current) hide();
    };
    const onOut = (e: PointerEvent) => {
      if (!current) return;
      const to = e.relatedTarget;
      if (to instanceof Node && current.contains(to)) return;
      hide();
    };
    const onFocusIn = (e: FocusEvent) => {
      const el = e.target;
      if (!(el instanceof HTMLElement) || !el.matches(':focus-visible')) return;
      // Only the focused element's own title: tipTarget would otherwise move an ancestor's
      // title that no hide() ever restores.
      if (!el.hasAttribute('title') && !el.hasAttribute(TIP_ATTR)) return;
      const hit = tipTarget(el);
      if (hit) schedule(el, hit.text);
    };
    const onFocusOut = (e: FocusEvent) => {
      if (current && e.target === current) hide();
    };
    const onKey = (e: KeyboardEvent) => {
      // Escape closes it; any other key only hides a tooltip opened by the mouse.
      if (e.key === 'Escape' || (current && document.activeElement !== current)) hide();
    };

    document.addEventListener('pointerover', onOver, { passive: true });
    document.addEventListener('pointerout', onOut, { passive: true });
    document.addEventListener('pointerdown', hide, { passive: true, capture: true });
    document.addEventListener('wheel', hide, { passive: true, capture: true });
    document.addEventListener('scroll', hide, { passive: true, capture: true });
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    document.addEventListener('keydown', onKey, { capture: true });
    window.addEventListener('blur', hide);
    window.addEventListener('resize', hide);

    return () => {
      hide();
      document.removeEventListener('pointerover', onOver);
      document.removeEventListener('pointerout', onOut);
      document.removeEventListener('pointerdown', hide, { capture: true });
      document.removeEventListener('wheel', hide, { capture: true });
      document.removeEventListener('scroll', hide, { capture: true });
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
      document.removeEventListener('keydown', onKey, { capture: true });
      window.removeEventListener('blur', hide);
      window.removeEventListener('resize', hide);
      tip.remove();
    };
  }, []);

  return null;
}
