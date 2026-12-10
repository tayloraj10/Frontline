import { useLayoutEffect, useState } from "react";

/**
 * For a single row of chips that each have a condensed and an expanded look. Direct children
 * marked `data-fit` get `data-expanded`, in DOM order (so order them by priority), for as long
 * as the row still fits. Returns the ref for the row, which needs `data-measuring:*:shrink-0`.
 */
export function useFitChips() {
  const [row, setRow] = useState<HTMLElement | null>(null);

  useLayoutEffect(() => {
    if (!row) return;
    const fit = () => {
      const chips = Array.from(row.querySelectorAll<HTMLElement>(":scope > [data-fit]"));
      row.setAttribute("data-measuring", "");
      chips.forEach((chip) => chip.removeAttribute("data-expanded"));
      for (const chip of chips) {
        chip.setAttribute("data-expanded", "");
        if (row.scrollWidth > row.clientWidth) {
          chip.removeAttribute("data-expanded");
          break;
        }
      }
      row.removeAttribute("data-measuring");
    };

    fit();
    // Refit when the room changes, when a chip comes or goes, and when its numbers change.
    const resize = new ResizeObserver(fit);
    resize.observe(row);
    if (row.parentElement) resize.observe(row.parentElement);
    const content = new MutationObserver(fit);
    content.observe(row, { childList: true, subtree: true, characterData: true });
    window.addEventListener("resize", fit);
    document.fonts.ready.then(fit);
    return () => {
      resize.disconnect();
      content.disconnect();
      window.removeEventListener("resize", fit);
    };
  }, [row]);

  return setRow;
}
