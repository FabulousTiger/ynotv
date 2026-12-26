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

describe.each([
    ['getLiveCategories', 'category_id', 'category_id', 'src_'],
    ['getLiveStreams', 'stream_id', 'stream_id', 'src_'],
    ['getVodCategories', 'category_id', 'category_id', 'src_vod_'],
    ['getVodStreams', 'stream_id', 'stream_id', 'src_'],
    ['getSeriesCategories', 'category_id', 'category_id', 'src_series_'],
    ['getSeries', 'series_id', 'series_id', 'src_'],
] as const)('XtreamClient.%s', (method, rawId, mappedId, prefix) => {
    const idsOf = async (data: unknown) => ((await clientFor(data)[method]()) as any[]).map((row) => row[mappedId]);
    const row = (id: unknown) => ({ [rawId]: id, name: 'x' });

    it.each([
        ['an array', [row(1), row('2')]],
        ['an object keyed by index', { 0: row(1), 1: row('2') }],
        ['an object with gaps in its index', { 3: row(1), 7: row('2') }],
    ])('accepts %s', async (_name, data) => {
        expect(await idsOf(data)).toEqual([`${prefix}1`, `${prefix}2`]);
    });

    it('accepts one bare row and the ID 0', async () => {
        expect(await idsOf(row(0))).toEqual([`${prefix}0`]);
    });

    it.each([[[]], [{}], [null], [false], ['']])('reads %j as an empty list', async (data) => {
        expect(await idsOf(data)).toEqual([]);
    });

    it.each([
        [{ data: [] }],
        [{ data: [{ [rawId]: 1 }] }],
        [{ user_info: { auth: 1 }, server_info: {} }],
        [{ 0: { data: [] } }],
        ['<html>'],
        [[row(1), row(null)]],
        [[row(undefined)]],
        [[row(' ')]],
        [[row({})]],
        [[null]],
        [[[]]],
    ])('rejects %j', async (data) => {
        await expect(idsOf(data)).rejects.toThrow('Unexpected reply');
    });
});

it('XtreamClient.getSeriesInfo rejects an episode list without IDs', async () => {
    await expect(clientFor({ episodes: { 1: { data: [] } } }).getSeriesInfo('src_1')).rejects.toThrow('Unexpected reply');
    const seasons = await clientFor({ episodes: { 1: [{ id: '5', title: 'a' }], 2: [] } }).getSeriesInfo('src_2');
    expect(seasons.map((s) => s.episodes.map((e) => e.id))).toEqual([['src_5'], []]);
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
