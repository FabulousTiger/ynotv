import { describe, it, expect, vi } from 'vitest';
import fc from 'fast-check';
import {
  BackStack, buildChannelCount, buildChannelPage, buildProgramsQuery, buildVodCount, buildVodPage,
  formatDuration, groupPrograms, likePattern, progressPct, resumePoint, stepIndex,
} from '../logic';

const count = (sql: string) => (sql.match(/\?/g) ?? []).length;

describe('channel queries', () => {
  it('pages a category through the membership table with limit/offset last', () => {
    const q = buildChannelPage({ kind: 'category', categoryId: 'src_5', sourceId: 'src' }, ['src'], 200, 100);
    expect(q.sql).toContain('channel_categories cc JOIN channels c');
    expect(q.params).toEqual(['src', 'src_5', 100, 200]);
    expect(count(q.sql)).toBe(q.params.length);
  });

  it('restricts all/favourites to enabled sources', () => {
    const q = buildChannelPage({ kind: 'favorites' }, ['a', 'b'], 0, 50);
    expect(q.sql).toContain('c.source_id IN (?, ?)');
    expect(q.sql).toContain('c.is_favorite = 1');
    expect(q.params).toEqual(['a', 'b', 50, 0]);
  });

  it('never produces an empty IN list', () => {
    const q = buildChannelCount({ kind: 'all' }, []);
    expect(q.sql).not.toMatch(/IN \(\)/);
    expect(count(q.sql)).toBe(q.params.length);
  });

  it('placeholder count matches params for every filter', () => {
    fc.assert(fc.property(
      fc.array(fc.string(), { maxLength: 4 }),
      fc.string(),
      fc.array(fc.string(), { maxLength: 5 }),
      (sources, text, ids) => {
        for (const f of [{ kind: 'all' as const }, { kind: 'favorites' as const }, { kind: 'search' as const, text }, { kind: 'ids' as const, ids }]) {
          const p = buildChannelPage(f, sources, 0, 10);
          const c = buildChannelCount(f, sources);
          if (count(p.sql) !== p.params.length || count(c.sql) !== c.params.length) return false;
        }
        return true;
      }));
  });

  it('escapes LIKE wildcards in search text', () => {
    expect(likePattern('50%_off')).toBe('%50\\%\\_off%');
  });
});

describe('programmes', () => {
  const now = Date.parse('2026-12-23T12:30:00Z');
  const row = (id: string, s: string, e: string, title = 't') => ({ stream_id: id, title, start: s, end: e });

  it('keeps now and next per channel, drops ended, sorts by start', () => {
    const g = groupPrograms([
      row('1', '2026-12-23T14:00:00Z', '2026-12-23T15:00:00Z', 'later'),
      row('1', '2026-12-23T11:00:00Z', '2026-12-23T12:00:00Z', 'ended'),
      row('1', '2026-12-23T12:00:00Z', '2026-12-23T13:00:00Z', 'now'),
      row('1', '2026-12-23T13:00:00Z', '2026-12-23T14:00:00Z', 'next'),
    ], now);
    expect(g.get('1')!.map((p) => p.title)).toEqual(['now', 'next']);
  });

  it('progress is clamped 0..100', () => {
    expect(progressPct({ start: now - 1000, end: now + 1000 }, now)).toBe(50);
    expect(progressPct({ start: now + 1, end: now + 2 }, now)).toBe(0);
    expect(progressPct({ start: now - 2, end: now - 1 }, now)).toBe(100);
  });

  it('query has one placeholder per param', () => {
    const q = buildProgramsQuery(['1', '2', '3'], now, now + 3600_000);
    expect(count(q.sql)).toBe(q.params.length);
  });
});

describe('vod', () => {
  it('filters series by category and name', () => {
    const q = buildVodPage('series', ['s'], { categoryId: '7', text: 'office', offset: 0, limit: 60 });
    expect(q.sql).toContain('FROM vodSeries');
    expect(q.params).toEqual(['s', '7', '%"7"%', '%office%', 60, 0]);
    expect(count(q.sql)).toBe(q.params.length);
  });

  it('count query keeps the filters and drops paging', () => {
    const q = buildVodCount('movie', ['a', 'b'], { categoryId: '3', text: 'x' });
    expect(q.sql).toMatch(/SELECT COUNT\(\*\) AS n FROM vodMovies WHERE/);
    expect(q.sql).not.toContain('LIMIT');
    expect(count(q.sql)).toBe(q.params.length);
  });

  it('resume only between 30 s and 95 %', () => {
    expect(resumePoint(10, 1000)).toBe(0);
    expect(resumePoint(500.7, 1000)).toBe(500);
    expect(resumePoint(990, 1000)).toBe(0);
    expect(resumePoint(120, 0)).toBe(120);
  });

  it('formats durations', () => {
    expect(formatDuration(65)).toBe('1:05');
    expect(formatDuration(3725)).toBe('1:02:05');
  });
});

describe('BackStack', () => {
  it('closes the newest layer first and reports empty', () => {
    const s = new BackStack();
    const a = vi.fn();
    const b = vi.fn();
    s.push(a);
    s.push(b);
    expect(s.back()).toBe(true);
    expect(b).toHaveBeenCalledOnce();
    expect(a).not.toHaveBeenCalled();
    expect(s.back()).toBe(true);
    expect(s.back()).toBe(false);
  });

  it('removing a self-closed layer skips it on back', () => {
    const s = new BackStack();
    const a = vi.fn();
    const id = s.push(vi.fn());
    s.push(a);
    expect(s.remove(id)).toBe(true);
    s.back();
    expect(a).toHaveBeenCalledOnce();
    expect(s.size).toBe(0);
  });
});

describe('stepIndex', () => {
  it('wraps both ways and stays in range', () => {
    expect(stepIndex(0, -1, 5)).toBe(4);
    expect(stepIndex(4, 1, 5)).toBe(0);
    expect(stepIndex(0, 1, 0)).toBe(-1);
    fc.assert(fc.property(fc.integer({ min: 0, max: 1000 }), fc.integer({ min: -50, max: 50 }), fc.integer({ min: 1, max: 1000 }),
      (i, d, n) => { const r = stepIndex(i % n, d, n); return r >= 0 && r < n; }));
  });
});
