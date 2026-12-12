import { useLayoutEffect, type RefObject } from 'react';

interface Box {
  top: number;
  right: number;
}

/** The right column starts where the video ends and runs from the top section to the panel's bottom. */
export function searchColumnGeometry(panel: Box, section: Box, preview: Box) {
  return {
    top: Math.max(0, Math.round(section.top - panel.top)),
    width: Math.max(0, Math.round(panel.right - preview.right)),
  };
}

/** Publishes the column's position as CSS variables, following the preview pane as it is resized. */
export function useSearchColumn(panelRef: RefObject<HTMLElement | null>, active: boolean) {
  useLayoutEffect(() => {
    const panel = panelRef.current;
    const section = panel?.querySelector<HTMLElement>(':scope > .guide-top-section');
    const preview = section?.querySelector<HTMLElement>(':scope > .guide-preview-pane');
    if (!active || !panel || !section || !preview) return;

    const update = () => {
      const { top, width } = searchColumnGeometry(
        panel.getBoundingClientRect(), section.getBoundingClientRect(), preview.getBoundingClientRect());
      panel.style.setProperty('--search-column-top', `${top}px`);
      panel.style.setProperty('--search-column-width', `${width}px`);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(panel);
    observer.observe(section);
    observer.observe(preview);
    return () => {
      observer.disconnect();
      panel.style.removeProperty('--search-column-top');
      panel.style.removeProperty('--search-column-width');
    };
  }, [panelRef, active]);
}
