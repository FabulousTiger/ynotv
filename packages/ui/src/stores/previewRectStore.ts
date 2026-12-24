// Where the guide or sports preview video sits on screen. It changes on every step of a window
// resize; kept out of App state so only the parts that draw around it re-render (the glass
// backdrop's video cutout, the sports multiview overlay), not the whole app.
import { create } from 'zustand';
import type { ReactNode } from 'react';

export interface PreviewRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export function sameRect(a: PreviewRect | null, b: PreviewRect | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height;
}

interface PreviewRectState {
  rect: PreviewRect | null;
  setRect: (rect: PreviewRect | null) => void;
}

export const usePreviewRectStore = create<PreviewRectState>((set, get) => ({
  rect: null,
  setRect: (rect) => {
    if (!sameRect(get().rect, rect)) set({ rect });
  },
}));

/** Renders children with the current rect; only this re-renders when the rect moves. */
export function PreviewRectConsumer({ children }: { children: (rect: PreviewRect | null) => ReactNode }) {
  const rect = usePreviewRectStore((s) => s.rect);
  return children(rect);
}
