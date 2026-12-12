import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { MIN_PANE_HEIGHT, resizeSplitPanes, splitPaneHeights } from '../../services/splitPanes';
import { useSearchPanelStore } from '../../stores/searchPanelStore';

const HEADER_HEIGHT = 32;
const DIVIDER_HEIGHT = 8;

interface Pane {
  id: string;
  name: string;
  heading: ReactNode;
  rows: ReactNode;
}

export function ProviderPanes({ panes }: { panes: Pane[] }) {
  const { t } = useTranslation('probe');
  const prefix = useId();
  const viewport = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const splitWeights = useSearchPanelStore((state) => state.splitWeights);
  const setSplitWeights = useSearchPanelStore((state) => state.setSplitWeights);
  const drag = useRef<{ pointer: number; startY: number; resize: (delta: number) => void } | null>(null);

  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setHeight(entry.contentRect.height));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const open = panes.filter(({ id }) => !collapsed.has(id));
  const weights = open.map(({ id }) => Object.prototype.hasOwnProperty.call(splitWeights, id) ? splitWeights[id] : 1);
  const available = height - (panes.length - open.length) * HEADER_HEIGHT - (panes.length - 1) * DIVIDER_HEIGHT;
  const budget = open.length > 3
    ? Math.max(open.length * MIN_PANE_HEIGHT + 48, available * open.length / 3)
    : available;
  const heights = splitPaneHeights(weights, budget);

  const resize = (before: number, after: number, delta: number) => {
    const next = resizeSplitPanes(weights, budget, before, after, delta);
    setSplitWeights({ ...splitWeights, ...Object.fromEntries(open.map(({ id }, i) => [id, next[i]])) });
  };
  const reset = () => {
    setSplitWeights({ ...splitWeights, ...Object.fromEntries(panes.map(({ id }) => [id, 1])) });
  };

  return (
    <div className="spp-results spp-provider-panes" ref={viewport}>
      {panes.map(({ id, name, heading, rows }, index) => {
        const bodyId = `${prefix}-pane-${index}`;
        const isCollapsed = collapsed.has(id);
        const before = open.findIndex((pane) => pane.id === id);
        const after = open.findIndex((pane) => pane.id === panes[index + 1]?.id);
        const canResize = before >= 0 && after >= 0 && heights[before] + heights[after] > 2 * MIN_PANE_HEIGHT;
        return (
          <Fragment key={id}>
            <section className="spp-provider-pane" aria-labelledby={`${bodyId}-heading`}
              style={{ height: isCollapsed ? HEADER_HEIGHT : heights[before], flexShrink: !isCollapsed && open.length <= 3 ? 1 : 0 }}>
              <div className="spp-pane-header" style={{ height: HEADER_HEIGHT }}>
                <button type="button" className="spp-chip spp-collapse" aria-expanded={!isCollapsed}
                  aria-controls={bodyId} aria-label={t(isCollapsed ? 'panelExpandProvider' : 'panelCollapseProvider', { name })}
                  onClick={() => setCollapsed((prev) => {
                    const next = new Set(prev);
                    if (next.has(id)) next.delete(id);
                    else next.add(id);
                    return next;
                  })} />
                <div className="spp-pane-heading" id={`${bodyId}-heading`}>{heading}</div>
              </div>
              <div className="spp-pane-scroll" id={bodyId} hidden={isCollapsed} tabIndex={0}
                role="region" aria-label={name}>
                {!isCollapsed && rows}
              </div>
            </section>
            {index < panes.length - 1 && (
              <div className="spp-divider" style={{ height: DIVIDER_HEIGHT }}
                role="separator" aria-label={t('panelResizeProviders')} aria-orientation="horizontal"
                data-resizable={canResize} tabIndex={0}
                aria-valuemin={0} aria-valuemax={100}
                aria-valuenow={canResize ? Math.round(100 * (heights[before] - MIN_PANE_HEIGHT) /
                  (heights[before] + heights[after] - 2 * MIN_PANE_HEIGHT)) : 50}
                onDoubleClick={reset}
                onPointerDown={(event) => {
                  if (!canResize || event.button !== 0 || drag.current) return;
                  event.currentTarget.setPointerCapture(event.pointerId);
                  drag.current = { pointer: event.pointerId, startY: event.clientY, resize: (delta) => resize(before, after, delta) };
                }}
                onPointerMove={(event) => {
                  const current = drag.current;
                  if (current?.pointer === event.pointerId) current.resize(event.clientY - current.startY);
                }}
                onLostPointerCapture={() => { drag.current = null; }}
                onKeyDown={(event) => {
                  if (!['ArrowUp', 'ArrowDown', 'Home', 'End', 'Enter'].includes(event.key)) return;
                  event.preventDefault();
                  event.stopPropagation();
                  if (event.key === 'Enter') reset();
                  else if (canResize) {
                    const delta = { ArrowUp: -16, ArrowDown: 16, Home: -Infinity, End: Infinity };
                    resize(before, after, delta[event.key as keyof typeof delta]);
                  }
                }} />
            )}
          </Fragment>
        );
      })}
    </div>
  );
}
