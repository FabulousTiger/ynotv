// Pure helpers for the Android touch UI: SQL builders for paged queries,
// now/next grouping and the back-button stack. No DOM or Tauri access, so
// they are unit-tested directly (mobile/__tests__/logic.test.ts).

export type ChannelFilter =
  | { kind: 'all' }
  | { kind: 'category'; categoryId: string; sourceId: string }
  | { kind: 'favorites' }
  | { kind: 'search'; text: string }
  | { kind: 'ids'; ids: string[] };

export interface SqlQuery {
  sql: string;
  params: unknown[];
}

export interface MobileChannel {
  stream_id: string;
  source_id: string;
  name: string;
  stream_icon?: string | null;
  direct_url: string;
  channel_num?: number | null;
  is_favorite?: number | boolean | null;
  epg_channel_id?: string | null;
}

const CHANNEL_COLUMNS =
  'c.stream_id, c.source_id, COALESCE(NULLIF(c.alias, \'\'), c.name) AS name, c.stream_icon, c.direct_url, c.channel_num, c.is_favorite, c.epg_channel_id';

function placeholders(n: number): string {
  return Array.from({ length: n }, () => '?').join(', ');
}

/** Escape LIKE wildcards so user text matches literally. */
export function likePattern(text: string): string {
  return '%' + text.replace(/[\\%_]/g, (m) => '\\' + m) + '%';
}

function channelWhere(filter: ChannelFilter, sourceIds: string[]): { from: string; where: string[]; params: unknown[] } {
  const where: string[] = ['(c.enabled IS NULL OR c.enabled = 1)'];
  const params: unknown[] = [];
  let from = 'channels c';
  if (filter.kind === 'category') {
    from = 'channel_categories cc JOIN channels c ON c.stream_id = cc.stream_id';
    where.push('cc.source_id = ?', 'cc.category_id = ?');
    params.push(filter.sourceId, filter.categoryId);
  } else {
    where.push(`c.source_id IN (${placeholders(sourceIds.length) || "''"})`);
    params.push(...sourceIds);
  }
  if (filter.kind === 'favorites') where.push('c.is_favorite = 1');
  if (filter.kind === 'search') {
    where.push("(c.name LIKE ? ESCAPE '\\' OR c.alias LIKE ? ESCAPE '\\')");
    const p = likePattern(filter.text.trim());
    params.push(p, p);
  }
  if (filter.kind === 'ids') {
    where.push(`c.stream_id IN (${placeholders(filter.ids.length) || "''"})`);
    params.push(...filter.ids);
  }
  return { from, where, params };
}

/** One page of channels for a filter, in provider order. */
export function buildChannelPage(filter: ChannelFilter, sourceIds: string[], offset: number, limit: number): SqlQuery {
  const { from, where, params } = channelWhere(filter, sourceIds);
  const order = filter.kind === 'search'
    ? 'ORDER BY (c.name LIKE ? ESCAPE \'\\\') DESC, c.name COLLATE NOCASE'
    : 'ORDER BY COALESCE(c.provider_order, c.channel_num, 999999999), c.name COLLATE NOCASE';
  const orderParams = filter.kind === 'search' ? [filter.text.trim().replace(/[\\%_]/g, (m) => '\\' + m) + '%'] : [];
  return {
    sql: `/* mobile:channels */ SELECT ${CHANNEL_COLUMNS} FROM ${from} WHERE ${where.join(' AND ')} ${order} LIMIT ? OFFSET ?`,
    params: [...params, ...orderParams, limit, offset],
  };
}

export function buildChannelCount(filter: ChannelFilter, sourceIds: string[]): SqlQuery {
  const { from, where, params } = channelWhere(filter, sourceIds);
  return { sql: `/* mobile:channel_count */ SELECT COUNT(*) AS n FROM ${from} WHERE ${where.join(' AND ')}`, params };
}

export function buildCategoryList(sourceIds: string[]): SqlQuery {
  return {
    sql: `/* mobile:categories */ SELECT category_id, source_id, COALESCE(NULLIF(alias, ''), category_name) AS name, channel_count
      FROM categories WHERE source_id IN (${placeholders(sourceIds.length) || "''"}) AND (enabled IS NULL OR enabled = 1)
      ORDER BY COALESCE(display_order, 999999), category_name COLLATE NOCASE`,
    params: [...sourceIds],
  };
}

/** Programmes overlapping [fromMs, toMs) for the given channels. */
export function buildProgramsQuery(streamIds: string[], fromMs: number, toMs: number): SqlQuery {
  return {
    sql: `/* mobile:programs */ SELECT stream_id, title, start, end FROM programs_effective
      WHERE stream_id IN (${placeholders(streamIds.length) || "''"}) AND end > ? AND start < ? ORDER BY stream_id, start`,
    params: [...streamIds, new Date(fromMs).toISOString(), new Date(toMs).toISOString()],
  };
}

export interface ProgramSlot {
  stream_id: string;
  title: string;
  start: number;
  end: number;
}

function toMs(v: unknown): number {
  if (typeof v === 'number') return v;
  const t = Date.parse(String(v));
  return Number.isFinite(t) ? t : NaN;
}

/** Group programme rows per channel, sorted, dropping ended ones, at most `max` each. */
export function groupPrograms(rows: Array<Record<string, unknown>>, nowMs: number, max = 2): Map<string, ProgramSlot[]> {
  const out = new Map<string, ProgramSlot[]>();
  const slots = rows
    .map((r) => ({ stream_id: String(r.stream_id), title: String(r.title ?? ''), start: toMs(r.start), end: toMs(r.end) }))
    .filter((p) => Number.isFinite(p.start) && Number.isFinite(p.end) && p.end > nowMs)
    .sort((a, b) => a.start - b.start);
  for (const p of slots) {
    const list = out.get(p.stream_id) ?? [];
    if (list.length < max) list.push(p);
    out.set(p.stream_id, list);
  }
  return out;
}

export function progressPct(p: { start: number; end: number }, nowMs: number): number {
  if (p.end <= p.start) return 0;
  return Math.round(Math.min(1, Math.max(0, (nowMs - p.start) / (p.end - p.start))) * 100);
}

export function formatClock(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
  return `${h > 0 ? h + ':' : ''}${mm}:${String(sec).padStart(2, '0')}`;
}

export type VodKind = 'movie' | 'series';

/** One page of movies or series, newest first, optionally by category and name. */
export function buildVodPage(kind: VodKind, sourceIds: string[], opts: { categoryId?: string | null; text?: string; offset: number; limit: number }): SqlQuery {
  const table = kind === 'movie' ? 'vodMovies' : 'vodSeries';
  const id = kind === 'movie' ? 'stream_id' : 'series_id';
  const image = kind === 'movie' ? 'stream_icon' : 'COALESCE(cover, stream_icon)';
  const where = [`source_id IN (${placeholders(sourceIds.length) || "''"})`];
  const params: unknown[] = [...sourceIds];
  if (opts.categoryId) {
    where.push('(category_id = ? OR category_ids LIKE ?)');
    params.push(opts.categoryId, `%"${opts.categoryId}"%`);
  }
  if (opts.text && opts.text.trim()) {
    where.push("name LIKE ? ESCAPE '\\'");
    params.push(likePattern(opts.text.trim()));
  }
  return {
    sql: `/* mobile:vod_${kind} */ SELECT ${id} AS id, source_id, COALESCE(NULLIF(title, ''), name) AS name, ${image} AS image, year, ${kind === 'movie' ? 'direct_url, container_extension' : "'' AS direct_url, NULL AS container_extension"}
      FROM ${table} WHERE ${where.join(' AND ')} ORDER BY added DESC, name COLLATE NOCASE LIMIT ? OFFSET ?`,
    params: [...params, opts.limit, opts.offset],
  };
}

export function buildVodCount(kind: VodKind, sourceIds: string[], opts: { categoryId?: string | null; text?: string }): SqlQuery {
  const page = buildVodPage(kind, sourceIds, { ...opts, offset: 0, limit: 0 });
  const from = page.sql.indexOf(' FROM ');
  const order = page.sql.lastIndexOf(' ORDER BY ');
  return { sql: `/* mobile:vod_count */ SELECT COUNT(*) AS n${page.sql.slice(from, order)}`, params: page.params.slice(0, -2) };
}

/** Resume point: none when barely started or nearly finished. */
export function resumePoint(progress: number | null | undefined, duration: number | null | undefined): number {
  const p = progress ?? 0;
  const d = duration ?? 0;
  if (p < 30) return 0;
  if (d > 0 && p > d * 0.95) return 0;
  return Math.floor(p);
}

/** Back-button stack: the newest layer (sheet, player, detail) closes first. */
export class BackStack {
  private layers: Array<{ id: number; close: () => void }> = [];
  private seq = 0;

  push(close: () => void): number {
    const id = ++this.seq;
    this.layers.push({ id, close });
    return id;
  }

  /** Remove a layer that closed itself (not via back). Returns true if it existed. */
  remove(id: number): boolean {
    const i = this.layers.findIndex((l) => l.id === id);
    if (i < 0) return false;
    this.layers.splice(i, 1);
    return true;
  }

  /** Handle one back press. Returns false when nothing was open. */
  back(): boolean {
    const top = this.layers.pop();
    if (!top) return false;
    top.close();
    return true;
  }

  get size(): number {
    return this.layers.length;
  }
}

/** Move within a list for channel up/down, wrapping at both ends. */
export function stepIndex(index: number, delta: number, total: number): number {
  if (total <= 0) return -1;
  return (((index + delta) % total) + total) % total;
}
