import { afterEach, expect, it, vi } from 'vitest';
import { fetchAndParseM3U, parseM3U } from '../m3u-parser';

const valid = '#EXTM3U\n#EXTINF:-1,First\nhttp://example.invalid/a\n';
afterEach(() => vi.unstubAllGlobals());

it.each(['#EXTINF:-1,Second', '#EXTINF:-1,Second\nbroken', '#EXTINF:-1,Second\n#EXTINF:-1,Third\nhttp://x'])
('rejects unfinished local and HTTP entries %s', async tail => {
  vi.stubGlobal('window', {});
  vi.stubGlobal('fetch', async () => new Response(valid + tail));
  await expect(fetchAndParseM3U('http://example.invalid', 's')).rejects.toThrow('Unexpected reply');
  expect(() => parseM3U(valid + tail, 's')).toThrow('Unexpected reply');
});

it('rejects partial HTTP even with complete entries', async () => {
  vi.stubGlobal('window', {});
  vi.stubGlobal('fetch', async () => new Response(valid, { status: 206 }));
  await expect(fetchAndParseM3U('http://example.invalid', 's')).rejects.toThrow('Unexpected reply');
});
