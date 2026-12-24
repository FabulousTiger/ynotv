// Per-team channel paging: rows deleted between pages must not hide later rows, and preparing rows yields to the UI.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DatabaseSync } from 'node:sqlite';

const sqlite = new DatabaseSync(':memory:');
const hooks: { afterFirstChannelPage?: () => void } = {};
const firstRead = new Set<object>();
let reads = 0;

// Rows count the first read of their name, which preparing a row does.
function counted(row: any): any {
  const name = row.name;
  const out = { ...row };
  Object.defineProperty(out, 'name', {
    enumerable: true,
    get() {
      if (!firstRead.has(out)) { firstRead.add(out); reads++; }
      return name;
    },
  });
  return out;
}

vi.mock('../../../db', () => ({
  db: {
    query: async (sql: string, params: unknown[] = []) => {
      const rows = sqlite.prepare(sql).all(...(params as any[]));
      if (sql.includes('FROM channels') && hooks.afterFirstChannelPage) {
        const hook = hooks.afterFirstChannelPage;
        hooks.afterFirstChannelPage = undefined;
        hook();
      }
      return rows.map(counted);
    },
  },
}));

import { matchTeamsToChannels } from '../teamChannelMatcher';

const id = (i: number) => `a${String(i).padStart(5, '0')}`;
const arsenal = { id: '359', name: 'Arsenal', shortName: 'Arsenal', leagueId: 'soccer-eng.1' } as any;

beforeEach(() => {
  sqlite.exec('DROP TABLE IF EXISTS channels; DROP TABLE IF EXISTS categories');
  sqlite.exec('CREATE TABLE channels (stream_id TEXT PRIMARY KEY, name TEXT, alias TEXT, source_id TEXT, category_ids TEXT, enabled INTEGER)');
  sqlite.exec('CREATE TABLE categories (category_id TEXT PRIMARY KEY, source_id TEXT, category_name TEXT)');
  const ins = sqlite.prepare('INSERT INTO channels VALUES (?, ?, NULL, ?, ?, 1)');
  for (let i = 0; i < 12000; i++) ins.run(id(i), i === 5050 ? 'UK: ARSENAL' : `XX: ARSENAL FAN SHOW REPLAY ${i}`, 's1', '[]');
  (globalThis as any).window = (globalThis as any).window || {};
  (globalThis as any).window.storage = { getSources: async () => ({ data: [{ id: 's1', enabled: true }] }) };
  firstRead.clear();
  reads = 0;
});

describe('per-team channel paging', () => {
  it('still reads a later row when earlier rows are deleted between pages', async () => {
    hooks.afterFirstChannelPage = () => sqlite.exec(`DELETE FROM channels WHERE stream_id < '${id(100)}'`);
    const res = await matchTeamsToChannels('soccer-eng.1', [arsenal]);
    expect(res.suggestions[0].candidates[0]?.channel.stream_id).toBe(id(5050));
  });

  it('gives the UI a turn while preparing many rows, not only while scoring', async () => {
    const deltas: number[] = [];
    let last = 0;
    let done = false;
    const tick = () => {
      deltas.push(reads - last);
      last = reads;
      if (!done) setTimeout(tick, 0);
    };
    setTimeout(tick, 0);
    await matchTeamsToChannels('soccer-eng.1', [arsenal]);
    done = true;
    expect(reads).toBeGreaterThanOrEqual(12000);
    expect(Math.max(...deltas)).toBeLessThanOrEqual(2500);
  });
});
