import { describe, expect, it } from 'vitest';
import { usePreviewRectStore, sameRect } from '../previewRectStore';

describe('previewRectStore', () => {
  it('does not notify subscribers when the same rect is set again (resize steps that do not move the video)', () => {
    usePreviewRectStore.getState().setRect(null);
    let calls = 0;
    const unsub = usePreviewRectStore.subscribe(() => { calls++; });
    usePreviewRectStore.getState().setRect({ left: 1, top: 2, width: 3, height: 4 });
    usePreviewRectStore.getState().setRect({ left: 1, top: 2, width: 3, height: 4 });
    expect(calls).toBe(1);
    usePreviewRectStore.getState().setRect({ left: 1, top: 2, width: 5, height: 4 });
    expect(calls).toBe(2);
    usePreviewRectStore.getState().setRect(null);
    expect(calls).toBe(3);
    unsub();
  });

  it('compares rects by value', () => {
    expect(sameRect(null, null)).toBe(true);
    expect(sameRect(null, { left: 0, top: 0, width: 0, height: 0 })).toBe(false);
    expect(sameRect({ left: 0, top: 0, width: 1, height: 1 }, { left: 0, top: 0, width: 1, height: 1 })).toBe(true);
  });
});
