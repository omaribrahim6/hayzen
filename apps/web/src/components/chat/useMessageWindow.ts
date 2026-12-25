import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

/** Messages drawn when a chat opens, and added per step back. */
export const MESSAGE_BATCH = 30;

/**
 * Draws only the latest messages of a chat and adds earlier ones as the student nears the top.
 * `row` goes on the list item above the oldest drawn message, which offers `showEarlier`.
 */
export function useMessageWindow(count: number, scroller: RefObject<HTMLElement | null>) {
  const [start, setStart] = useState(() => Math.max(0, count - MESSAGE_BATCH));
  const row = useRef<HTMLLIElement>(null);
  const before = useRef<{ fromEnd: number; focused: boolean; list: Element | null } | null>(null);

  const showEarlier = useCallback(() => {
    const el = scroller.current;
    if (!el || !row.current) return;
    before.current = {
      fromEnd: el.scrollHeight - el.scrollTop,
      focused: row.current.contains(document.activeElement),
      list: row.current.parentElement,
    };
    setStart((s) => Math.max(0, s - MESSAGE_BATCH));
  }, [scroller]);

  // Keep the text being read in place, and keep focus in the chat once the button is gone.
  useLayoutEffect(() => {
    const el = scroller.current;
    const was = before.current;
    before.current = null;
    if (!el || !was) return;
    el.scrollTop = el.scrollHeight - was.fromEnd;
    const first = was.list?.firstElementChild;
    if (was.focused && start === 0 && first instanceof HTMLElement) {
      first.tabIndex = -1;
      first.focus({ preventScroll: true });
    }
  }, [scroller, start]);

  // Observing again after each batch reports at once if the top is still near.
  useEffect(() => {
    if (!row.current) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) showEarlier();
      },
      { root: scroller.current, rootMargin: "400px 0px 0px" },
    );
    observer.observe(row.current);
    return () => observer.disconnect();
  }, [scroller, start, showEarlier]);

  return { start, row, showEarlier };
}
