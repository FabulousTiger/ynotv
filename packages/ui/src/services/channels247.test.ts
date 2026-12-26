import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { SQL_247_CANDIDATES, categoryIds247, is247Category, is247Name, isHidden247, isIn247Tab, splitCategories247 } from './channels247';

describe('is247Name', () => {
  it.each([
    '24/7', 'UK| 24/7 MOVIES', 'US| 24/7 SHOWS ᴴᴰ', '24-7 Friends', 'EN| 24|7 CARTOONS', '24 / 7 Simpsons',
    '24 - 7 Comedy', '24\\7 Kids', '²⁴/⁷ Seinfeld', '24⁄7 Movies', '２４／７ Anime', 'UK|24/7MOVIES', 'Friends 24/7',
    'DE| 24/7 SERIEN', '24/7-365 Cinema',
  ])('matches %s', (name) => {
    expect(is247Name(name)).toBe(true);
  });

  it.each([
    'F1 24', 'F1 24 7 Days', '2024/7', 'Match 2024/7/1', '24/70 Gold', '124/7', '24 Hours', '247 News', 'Channel 7',
    'UK| SPORT 24', '24/8', '7/24', 'NBA 24 / 77', '', null, undefined,
  ])('leaves %s alone', (name) => {
    expect(is247Name(name)).toBe(false);
  });

  it('ignores digits glued in front, whatever follows', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 9 }), fc.string().filter((s) => !is247Name(s)), (digit, tail) => {
        expect(is247Name(`${digit}24/7${tail}`)).toBe(false);
      })
    );
  });

  it('category cache agrees with the plain check', () => {
    for (const name of ['UK| 24/7 MOVIES', 'UK| SPORT', 'UK| 24/7 MOVIES']) expect(is247Category(name)).toBe(is247Name(name));
  });
});

const categories = [
  { category_id: 'c1', category_name: 'UK| 24/7 MOVIES' },
  { category_id: 'c2', category_name: 'UK| Vista ENTERTAINMENT' },
  { category_id: 'c3', category_name: 'AR| 24/7 AFLAM' },
];

describe('which channels are hidden and which go to the 24/7 tab', () => {
  const ids = categoryIds247(categories);

  it('finds the 24/7 categories', () => {
    expect([...ids].sort()).toEqual(['c1', 'c3']);
  });

  it.each([
    ['only in a 24/7 category', { name: 'Friends', category_ids: '["c1"]' }, true, true],
    ['24/7 name in an ordinary category', { name: '24/7 Orbit House', category_ids: '["c2"]' }, true, true],
    ['in a 24/7 and an ordinary category', { name: 'Friends', category_ids: '["c1","c2"]' }, false, true],
    ['ordinary channel', { name: 'BBC One', category_ids: '["c2"]' }, false, false],
    ['near miss name', { name: 'F1 24', category_ids: '["c2"]' }, false, false],
    ['no categories', { name: 'BBC One', category_ids: undefined }, false, false],
  ])('%s', (_label, channel, hidden, inTab) => {
    expect(isHidden247(channel, ids)).toBe(hidden);
    expect(isIn247Tab(channel, ids)).toBe(inTab);
  });

  it('every hidden channel is in the 24/7 tab', () => {
    const ids247 = fc.subarray(['c1', 'c2', 'c3']);
    fc.assert(
      fc.property(fc.string(), ids247, fc.boolean(), (name, catIds, named247) => {
        const channel = { name: named247 ? `${name} 24/7` : name, category_ids: JSON.stringify(catIds) };
        if (isHidden247(channel, ids)) expect(isIn247Tab(channel, ids)).toBe(true);
      })
    );
  });
});

// node:sqlite needs Node 22.5+; skipped where it is missing.
let DatabaseSync: (new (path: string) => any) | null = null;
try {
  ({ DatabaseSync } = await import('node:sqlite'));
} catch {
  DatabaseSync = null;
}

(DatabaseSync ? describe : describe.skip)('SQL_247_CANDIDATES on SQLite', () => {
  it('returns every channel the 24/7 tab needs, and the tab check drops the near misses', () => {
    const db = new DatabaseSync!(':memory:');
    db.exec(`CREATE TABLE channels (stream_id TEXT PRIMARY KEY, name TEXT, enabled INTEGER, category_ids TEXT);
      CREATE TABLE channel_categories (stream_id TEXT, source_id TEXT, category_id TEXT)`);
    const rows: [string, string, number | null, string][] = [
      ['a', 'Friends', null, '["c1"]'], ['b', '24/7 Orbit House', 1, '["c2"]'], ['c', '²⁴/⁷ Cartoons', null, '["c2"]'],
      ['d', 'F1 24', null, '["c2"]'], ['e', 'BBC One', null, '["c2"]'], ['f', '24/7 Off', 0, '["c2"]'],
    ];
    for (const [id, name, enabled, cats] of rows) {
      db.prepare('INSERT INTO channels VALUES (?, ?, ?, ?)').run(id, name, enabled, cats);
      for (const cat of JSON.parse(cats)) db.prepare('INSERT INTO channel_categories VALUES (?, ?, ?)').run(id, 's1', cat);
    }
    const ids = categoryIds247(categories);
    const found = db.prepare(SQL_247_CANDIDATES).all(JSON.stringify([...ids])) as { stream_id: string; name: string; category_ids: string }[];
    expect(found.map((r) => r.stream_id).sort()).toEqual(['a', 'b', 'c', 'd']);
    expect(found.filter((r) => isIn247Tab(r, ids)).map((r) => r.stream_id).sort()).toEqual(['a', 'b', 'c']);
  });
});

describe('splitCategories247', () => {
  const groups = [{ sourceId: 's1', categories }];
  const otherLanguage = (name: string | null | undefined) => (name ?? '').startsWith('AR|');

  it('moves 24/7 categories out of the list into the 24/7 tab', () => {
    const { groups: out, tab } = splitCategories247(groups, true, () => false);
    expect(out[0].categories.map((c) => c.category_id)).toEqual(['c2']);
    expect(tab.map((c) => c.category_id)).toEqual(['c1', 'c3']);
  });

  it('with the language filter on, the tab keeps only English and Scandinavian ones', () => {
    const { groups: out, tab } = splitCategories247(groups, true, otherLanguage);
    expect(out[0].categories.map((c) => c.category_id)).toEqual(['c2']);
    expect(tab.map((c) => c.category_id)).toEqual(['c1']);
  });

  it('setting off: list untouched, no tab', () => {
    const { groups: out, tab } = splitCategories247(groups, false, () => false);
    expect(out[0].categories.map((c) => c.category_id)).toEqual(['c1', 'c2', 'c3']);
    expect(tab).toEqual([]);
  });

  it('setting off with the language filter on drops only other languages', () => {
    const { groups: out } = splitCategories247(groups, false, otherLanguage);
    expect(out[0].categories.map((c) => c.category_id)).toEqual(['c1', 'c2']);
  });
});
