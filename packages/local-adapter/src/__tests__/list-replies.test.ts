// A reply that is not a list of rows must fail: a fake item made from it lets a sync delete every real one.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StalkerClient } from '../stalker-client';
import { XtreamClient } from '../xtream-client';

const clientFor = (data: unknown) => {
    const client = new XtreamClient({ baseUrl: 'http://test.tv', username: 'u', password: 'p' }, 'src');
    vi.spyOn(client as any, 'doFetchJson').mockResolvedValue(data);
    return client;
};

beforeEach(() => {
    ((XtreamClient as any).responseCache as Map<string, unknown>).clear();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); });

it.each([
    ['getVodStreams', 'stream_id'],
    ['getSeries', 'series_id'],
] as const)('XtreamClient.%s uses the title of a row without a name', async (method, id) => {
    const rows = await clientFor([
        { [id]: 1, name: null, title: 'Dune', category_id: '1' },
        { [id]: 2, name: '', title: 'Alien', category_id: '1' },
        { [id]: 3, name: 'Heat (1995)', title: 'Heat', category_id: '1' },
    ])[method]();
    expect(rows.map((row) => row.name)).toEqual(['Dune', 'Alien', 'Heat (1995)']);
    expect((rows as any).skippedIds).toBeUndefined();
});

describe.each([
    ['getLiveCategories', 'category_id', 'category_id', 'src_'],
    ['getLiveStreams', 'stream_id', 'stream_id', 'src_'],
    ['getVodCategories', 'category_id', 'category_id', 'src_vod_'],
    ['getVodStreams', 'stream_id', 'stream_id', 'src_'],
    ['getSeriesCategories', 'category_id', 'category_id', 'src_series_'],
    ['getSeries', 'series_id', 'series_id', 'src_'],
] as const)('XtreamClient.%s', (method, rawId, mappedId, prefix) => {
    const idsOf = async (data: unknown) => ((await clientFor(data)[method]()) as any[]).map((row) => row[mappedId]);
    const row = (id: unknown) => ({ category_id: '1', [rawId]: id, name: 'x', category_name: 'x' });

    it.each([
        ['an array', [row(1), row('2')]],
        ['an object keyed by index', { 0: row(1), 1: row('2') }],
        ['an object with gaps in its index', { 3: row(1), 7: row('2') }],
    ])('accepts %s', async (_name, data) => {
        expect(await idsOf(data)).toEqual([`${prefix}1`, `${prefix}2`]);
    });

    it('prefers a named duplicate after a blank row', async () => {
        const rows = await clientFor([{ ...row(1), name: '', category_name: ' ' }, row('1')])[method]();
        expect((rows as any[]).map(r => r[mappedId])).toEqual([`${prefix}1`]);
        expect(rows.skippedIds).toBeUndefined();
        expect(rows.incomplete).toBeUndefined();
    });

    it('rejects a list of only nameless rows', async () => {
        await expect(idsOf([{ [rawId]: 1 }])).rejects.toThrow('Unexpected reply');
    });

    it('leaves out nameless and repeated rows without calling the list incomplete', async () => {
        const rows = await clientFor([row(1), row('1'), { ...row(2), name: '', category_name: ' ' }])[method]();
        expect((rows as any[]).map((r) => r[mappedId])).toEqual([`${prefix}1`]);
        expect(rows.incomplete).toBeUndefined();
        expect(rows.skippedIds).toEqual([`${prefix}2`]);
    });

    it('accepts one bare row and the ID 0', async () => {
        expect(await idsOf(row(0))).toEqual([`${prefix}0`]);
    });

    it.each([[[]], [{}], [null], [false], ['']])('reads %j as an empty list', async (data) => {
        expect(await idsOf(data)).toEqual([]);
    });

    it.each([
        [{ data: [] }],
        [{ error: 'maintenance' }],
        [{ message: 'maintenance' }],
        [{ user_info: { auth: 0 } }],
        [{ data: [{ [rawId]: 1 }] }],
        [{ user_info: { auth: 1 }, server_info: {} }],
        [{ 0: { data: [] } }],
        ['<html>'],
        [[row(undefined)]],
        [[row(' ')]],
        [[row({})]],
        [[null]],
        [[[]]],
    ])('rejects %j', async (data) => {
        await expect(idsOf(data)).rejects.toThrow('Unexpected reply');
    });

    it('keeps the valid rows of a mixed list and marks it incomplete', async () => {
        const mixed = await clientFor([row(1), row(null), row(''), null, row('2')])[method]();
        expect((mixed as any[]).map((r) => r[mappedId])).toEqual([`${prefix}1`, `${prefix}2`]);
        expect(mixed.incomplete).toBe(true);
        expect((await clientFor([row(1)])[method]()).incomplete).toBeUndefined();
    });
});

it.each(['getLiveStreams', 'getVodStreams', 'getSeries'] as const)('XtreamClient.%s keeps rows without a category', async (method) => {
    const rows = await clientFor([null, '', undefined, '1'].map((category_id, i) => ({ stream_id: i, series_id: i, name: 'x', category_id })))[method]();
    expect((rows as any[]).map((r) => r.category_ids.length)).toEqual([0, 0, 0, 1]);
    expect(rows.incomplete).toBeUndefined();
});

it('XtreamClient.getSeriesInfo rejects an episode list without IDs', async () => {
    await expect(clientFor({ episodes: { 1: { data: [] } } }).getSeriesInfo('src_1')).rejects.toThrow('Unexpected reply');
    const seasons = await clientFor({ episodes: { 1: [{ id: '5', title: 'a' }], 2: [] } }).getSeriesInfo('src_2');
    expect(seasons.map((s) => s.episodes.map((e) => e.id))).toEqual([['src_5'], []]);
    // Season 2 came back empty: that does not say its episodes are gone
    expect(seasons.incomplete).toBe(true);
    const mixed = await clientFor({ episodes: { 1: [{ id: '5' }, { id: '' }] } }).getSeriesInfo('src_3');
    expect(mixed[0].episodes.map((e) => e.id)).toEqual(['src_5']);
    expect(mixed.incomplete).toBe(true);
});

describe('StalkerClient.getSeriesCategories', () => {
    const portal = (answer: (type: string) => unknown) => {
        const client = new StalkerClient({ baseUrl: 'http://test.tv', mac: '00:1A:79:00:00:00' }, 'src');
        vi.spyOn(client as any, 'ensureToken').mockResolvedValue(undefined);
        vi.spyOn(client as any, 'fetchStalker').mockImplementation(async (_action, type) => answer(type as string));
        return client;
    };
    const fail = () => { throw new Error('down'); };

    it('fails when neither request is answered', async () => {
        await expect(portal(fail).getSeriesCategories()).rejects.toThrow('down');
    });

    it('is empty when the portal says it has no series and the fallback fails', async () => {
        expect(await portal((type) => (type === 'series' ? [] : fail())).getSeriesCategories()).toEqual([]);
    });

    it('still falls back to the VOD categories', async () => {
        const categories = await portal((type) => (type === 'vod' ? [{ id: '4', title: 'TV shows' }] : fail())).getSeriesCategories();
        expect(categories.map((c) => c.category_id)).toEqual(['src_series_4']);
    });
});

describe('StalkerClient lists', () => {
    /** `answers` by `type/action`, already unwrapped from `js`; an Error is thrown, a function gets the parameters. */
    const portal = (answers: Record<string, unknown>) => {
        const client = new StalkerClient({ baseUrl: 'http://test.tv', mac: '00:1A:79:00:00:00' }, 'src');
        vi.spyOn(client as any, 'ensureToken').mockResolvedValue(undefined);
        vi.spyOn(client as any, 'fetchStalker').mockImplementation(async (action, type, params) => {
            const answer = answers[`${type}/${action}`];
            const data = typeof answer === 'function' ? answer(params) : answer;
            if (data instanceof Error) throw data;
            return structuredClone(data ?? []);
        });
        return client;
    };
    const channel = (id: unknown, genre = '1') => ({ id, name: 'x', cmd: 'http://x', tv_genre_id: genre });
    const genres = [{ id: '1', title: 'News' }, { id: '9', title: 'Adult' }];
    const live = (answers: Record<string, unknown>) =>
        portal({ 'itv/get_all_channels': { data: [channel(1)] }, 'itv/get_genres': genres, ...answers }).getLiveStreams();
    const adultPage = (rows: unknown[], total?: number) => ({ data: rows, total_items: total, max_page_items: 14 });

    it.each([
        ['getLiveCategories', 'itv/get_genres', 'src_'],
        ['getVodCategories', 'vod/get_categories', 'src_vod_'],
        ['getSeriesCategories', 'series/get_categories', 'src_series_'],
    ] as const)('%s: rejects a reply without IDs, keeps the valid rows of a mixed one', async (method, action, prefix) => {
        for (const bad of [{ error: 'x' }, { data: [] }, [{ title: 'a' }], [{ id: '', title: 'a' }], [null]]) {
            // Series categories fall back to the VOD ones, which are down here
            await expect(portal({ [action]: bad, ...(method === 'getSeriesCategories' && { 'vod/get_categories': new Error('Unexpected reply') }) })[method]())
                .rejects.toThrow('Unexpected reply');
        }
        const mixed = await portal({ [action]: [{ id: '4', title: 'a' }, { title: 'b' }] })[method]();
        expect(mixed.map((c) => c.category_id)).toEqual([`${prefix}4`]);
        expect(mixed.incomplete).toBe(true);
        const whole = await portal({ [action]: [{ id: '4', title: 'a' }] })[method]();
        expect(whole.incomplete).toBeFalsy();
    });

    it('getSeriesCategories: the VOD categories stand in without replacing the list', async () => {
        expect((await portal({ 'vod/get_categories': [{ id: '4', title: 'TV shows' }] }).getSeriesCategories()).incomplete).toBe(true);
    });

    it('getLiveStreams: rejects a reply without IDs and keeps the valid rows of a mixed one', async () => {
        for (const bad of [{ error: 'x' }, { data: { error: 'x' } }, { data: [{ name: 'x' }] }]) {
            await expect(live({ 'itv/get_all_channels': bad })).rejects.toThrow('Unexpected reply');
        }
        const mixed = await live({ 'itv/get_all_channels': { data: [channel(1), channel(' '), channel(2, '9')] } });
        expect(mixed.map((c) => c.stream_id)).toEqual(['src_1', 'src_2']);
        expect(mixed.incomplete).toBe(true);
    });

    it('getLiveStreams: is empty when only the adult requests return channels', async () => {
        expect(await live({ 'itv/get_all_channels': { data: [] }, 'itv/get_ordered_list': adultPage([channel(7, '9')], 1) })).toEqual([]);
    });

    it.each([
        ['the whole adult list', adultPage([channel(7, '9')], 1), genres, false],
        ['no adult genre', new Error('down'), [genres[0]], false],
        ['a failed adult request', new Error('down'), genres, true],
        ['an empty adult reply', adultPage([], 0), genres, true],
        ['an unreadable adult reply', { js: false, text: 'generated in: 0.02s' }, genres, true],
        ['a mixed adult reply', adultPage([channel(7, '9'), channel(null, '9')], 2), genres, true],
        ['fewer adult channels than the total', adultPage([channel(7, '9')], 20), genres, true],
        ['no genres', adultPage([], 0), [], true],
        ['an unreadable genre', adultPage([], 0), [genres[0], { title: 'Adult' }], true],
    ])('getLiveStreams with %s', async (_name, adult, genreReply, incomplete) => {
        const channels = await live({ 'itv/get_ordered_list': adult, 'itv/get_genres': genreReply });
        expect(channels[0].stream_id).toBe('src_1');
        expect(channels.incomplete ?? false).toBe(incomplete);
    });

    it('getLiveStreams: an empty adult reply is fine when the main list has that genre', async () => {
        const channels = await live({ 'itv/get_all_channels': { data: [channel(1, '9')] }, 'itv/get_ordered_list': adultPage([], 0) });
        expect(channels.incomplete).toBeUndefined();
    });

    describe.each([
        ['vod', 'src_vod_1'],
        ['series', 'src_series_1'],
    ] as const)('%s titles', (type, categoryId) => {
        const answer = (rows: unknown[]) => portal({ [`${type}/get_ordered_list`]: { data: rows, total_items: rows.length } });
        const bad = [{ name: 'Film' }, { id: '', name: 'Film' }, null];

        it('a category drops the ones without an ID, and gives none when none has one', async () => {
            const items = await answer([{ id: '7', name: 'Film' }, ...bad]).getCategoryItems(categoryId, type);
            expect(items.map((i) => i.stream_id)).toEqual([`src_${type}_7`]);
            const none = answer(bad).getCategoryItems(categoryId, type);
            // The series request falls back to the VOD list, which is empty here
            if (type === 'series') expect(await none).toEqual([]);
            else await expect(none).rejects.toThrow('Unexpected reply');
        });

        it('a search drops the ones without an ID', async () => {
            const search = (rows: unknown[]) => type === 'vod' ? answer(rows).searchVod('film') : answer(rows).searchSeries('film');
            expect((await search([{ id: '7', name: 'Film' }, ...bad])).items.map((i) => i.stream_id)).toEqual([`src_${type}_7`]);
            expect((await search(bad)).items).toEqual([]);
        });
    });

    describe('getLiveStreams: adult channel paging', () => {
        const rows = (from: number, count: number) => Array.from({ length: count }, (_, i) => channel(from + i, '9'));
        /** `answer` by page number; the portal gives up after `limit` requests so a runaway walk still ends. */
        const walk = async (answer: (page: number) => unknown, limit = 50) => {
            const pages: number[] = [];
            const channels = await live({ 'itv/get_ordered_list': (p: any) => {
                pages.push(Number(p.p));
                return pages.length > limit ? new Error('runaway') : answer(Number(p.p));
            } });
            return { count: channels.length - 1, incomplete: channels.incomplete ?? false, pages };
        };

        it.each([
            ['with a total', 20],
            ['with a total that is too high', 99],
            ['without a total', undefined],
        ])('stops when the portal ignores the page number, %s', async (_name, total) => {
            const { count, incomplete, pages } = await walk(() => adultPage(rows(100, 14), total));
            expect({ count, incomplete, pages }).toEqual({ count: 14, incomplete: true, pages: [1, 2] });
        });

        it('stops at a page limit when every page is new', async () => {
            const { incomplete, pages } = await walk((p) => adultPage(rows(p * 100, 14)), 2000);
            expect(pages.length).toBeLessThanOrEqual(500);
            expect(incomplete).toBe(true);
        });

        describe('with several adult genres', () => {
            const many = (n: number) => [genres[0], ...Array.from({ length: n }, (_, i) => ({ id: `${90 + i}`, title: 'Adult' }))];
            /** Channel IDs are unique per genre: 9000 and up for genre 90. */
            const page = (p: any, count: number) =>
                Array.from({ length: count }, (_, i) => channel(Number(p.genre) * 1000 + Number(p.p) * 20 + i, p.genre));

            it('keeps page two before 24 genres with totals', async () => {
                const channels = await live({
                    'itv/get_genres': many(25),
                    'itv/get_ordered_list': (p: any) => p.genre === '90'
                        ? adultPage(page(p, Number(p.p) <= 2 ? 1 : 0))
                        : adultPage(page(p, 1), 1),
                });
                expect(channels).toHaveLength(27);
                expect(channels.incomplete).toBe(true);
            });

            it('reads every genre to the total the portal reports', async () => {
                const channels = await live({
                    'itv/get_genres': many(3),
                    'itv/get_ordered_list': (p: any) => adultPage(page(p, p.p === '15' ? 4 : 14), 200),
                });
                expect(channels).toHaveLength(601);
                expect(channels.incomplete).toBeUndefined();
            });

            it('asks for the first page of every genre, however long the ones without a total are', async () => {
                const asked: string[] = [];
                const channels = await live({
                    'itv/get_genres': many(30),
                    'itv/get_ordered_list': (p: any) => { asked.push(p.genre); return adultPage(page(p, 14)); },
                });
                expect(new Set(asked).size).toBe(30);
                expect(asked).toHaveLength(30);
                expect(channels.incomplete).toBe(true);
            });

            it('a genre with a total leaves the page limit of the others alone', async () => {
                const asked: string[] = [];
                await live({
                    'itv/get_genres': many(2),
                    'itv/get_ordered_list': (p: any) => {
                        asked.push(p.genre);
                        return p.genre === '90' ? adultPage(page(p, 14), 14 * 40) : adultPage(page(p, 14));
                    },
                });
                expect(asked.filter((genre) => genre === '90')).toHaveLength(40);
                expect(asked.filter((genre) => genre === '91').length).toBeGreaterThan(20);
            });

            it('ends when the time is up, but still asks each genre once', async () => {
                let now = Date.now();
                vi.spyOn(Date, 'now').mockImplementation(() => now);
                const asked: string[] = [];
                await live({
                    'itv/get_genres': many(3),
                    'itv/get_ordered_list': (p: any) => { asked.push(p.genre); now += 10_000; return adultPage(page(p, 14)); },
                });
                expect(asked).toEqual(['90', '90', '91', '92']);
                // A total that is never reached is bounded too
                asked.length = 0;
                await live({
                    'itv/get_genres': many(1),
                    'itv/get_ordered_list': (p: any) => { asked.push(p.genre); now += 10_000; return adultPage(page(p, 14), 1e6); },
                });
                expect(asked).toHaveLength(6);
            });
        });

        it('walks past short pages to the total', async () => {
            const { count, incomplete, pages } = await walk((p) => ({ data: rows(p * 100, 10), total_items: '30' }));
            expect({ count, incomplete, pages }).toEqual({ count: 30, incomplete: false, pages: [1, 2, 3] });
        });

        it('walks past short pages without a total, and does not call the end certain', async () => {
            const { count, incomplete } = await walk((p) => ({ data: p <= 3 ? rows(p * 100, 10) : [] }));
            expect({ count, incomplete }).toEqual({ count: 30, incomplete: true });
        });

        it('does not count a repeated channel towards the total', async () => {
            const { count, incomplete } = await walk((p) => adultPage(p === 1 ? rows(100, 14) : rows(110, 6), 20));
            expect({ count, incomplete }).toEqual({ count: 16, incomplete: true });
        });
    });

    it.each([
        ['an adult reply that is no list', { 'itv/get_all_channels': { data: [channel(1, '9')] }, 'itv/get_ordered_list': {} }],
        ['a main list shorter than its total', { 'itv/get_all_channels': { data: [channel(1)], total_items: 2 }, 'itv/get_genres': [genres[0]] }],
    ])('getLiveStreams: %s is incomplete', async (_name, answers) => {
        expect((await live(answers)).incomplete).toBe(true);
    });

    describe('getSeriesInfo', () => {
        const season = (id: string) => ({ id, is_season: true, season_number: id, name: `Season ${id}` });
        const episodes = (from: number, count: number) => Array.from({ length: count }, (_, i) => ({ id: `e${from + i}` }));
        const page = (data: unknown[], total?: number) => ({ data, total_items: total, max_page_items: 14 });
        /** Season list `seasons`; episodes by `season:page`. */
        const info = (seasons: unknown, pages: Record<string, unknown>) => portal({
            'series/get_ordered_list': (p: any) => p.season_id === '0' ? (p.p === '0' ? seasons : page([])) : pages[`${p.season_id}:${p.p}`],
        }).getSeriesInfo('55');
        const two = page([season('1'), season('2')], 2);

        it('a duplicate-only retry does not complete a page count', async () => {
            let attempts = 0;
            const result = await portal({
                'series/get_ordered_list': (p: any) => {
                    if (p.season_id === '0') return page([season('1')], 1);
                    if (p.p === '2' && ++attempts === 1) return new Error('temporary failure');
                    return { data: episodes(p.p === '1' ? 14 : 0, 14), pages: 3, max_page_items: 14 };
                },
            }).getSeriesInfo('55');
            expect(attempts).toBe(2);
            expect(result.incomplete).toBe(true);
        });

        it.each([
            ['everything', two, { '1:0': page(episodes(0, 14), 16), '1:1': page(episodes(14, 2), 16), '2:0': page(episodes(20, 1), 1) }, 17, false],
            ['a failed season', two, { '1:0': page(episodes(0, 2), 2), '2:0': new Error('down') }, 2, true],
            ['a failed page', two, { '1:0': page(episodes(0, 14), 16), '1:1': new Error('down'), '2:0': page(episodes(20, 1), 1) }, 15, true],
            ['an empty page before the total', two, { '1:0': page(episodes(0, 14), 16), '1:1': page([]), '2:0': page(episodes(20, 1), 1) }, 15, true],
            ['an empty season', two, { '1:0': page(episodes(0, 2), 2), '2:0': page([], 0) }, 2, true],
            ['a missing season', page([season('1')], 2), { '1:0': page(episodes(0, 2), 2) }, 2, true],
            ['an episode without ID', page([season('1')], 1), { '1:0': page([{ id: 'e1' }, { name: 'x' }], 2) }, 1, true],
            ['only episodes without ID', two, { '1:0': page(episodes(0, 2), 2), '2:0': page([{ name: 'x' }], 1) }, 2, true],
            ['embedded episodes', page([{ id: '1', is_series: 1, series: [1, 2] }], 1), {}, 2, false],
            ['a short episode page without a total', page([season('1')], 1), { '1:0': page(episodes(0, 5)) }, 5, true],
            ['a short second page without a total', page([season('1')], 1), { '1:0': page(episodes(0, 14)), '1:1': page(episodes(14, 3)) }, 17, true],
            ['a repeated page without a total', page([season('1')], 1), { '1:0': page(episodes(0, 14)), '1:1': page(episodes(0, 14)), '1:2': page(episodes(0, 14)) }, 14, true],
            ['a season list without a total', page([season('1')]), { '1:0': page(episodes(0, 2), 2) }, 2, true],
            ['an episode listed twice', page([season('1')], 1), { '1:0': page([{ id: 'e1' }, { id: 'e1' }], 2) }, 1, true],
            ['a page count instead of a total', page([season('1')], 1), { '1:0': { data: episodes(0, 5), pages: 1 } }, 5, false],
            ['fewer pages than the page count', page([season('1')], 1), { '1:0': { data: episodes(0, 5), pages: 2 } }, 5, true],
            ['an unreadable embedded episode', page([{ id: '1', is_series: 1, series: [1, null] }], 1), {}, 1, true],
        ])('with %s', async (_name, seasons, pages, count, incomplete) => {
            const reply = await info(seasons, pages as Record<string, unknown>);
            expect(reply.flatMap((s) => s.episodes)).toHaveLength(count);
            expect(reply.incomplete ?? false).toBe(incomplete);
        });
    });
});
