import { afterEach, expect, it, vi } from 'vitest';
import { fetchAndParseM3U, parseM3U } from '../m3u-parser';

const valid = '#EXTM3U\n#EXTINF:-1,First\nhttp://example.invalid/a\n';
afterEach(() => vi.unstubAllGlobals());

it.each(['#EXTINF:-1,Second', '#EXTINF:-1,Second\nbroken', '#EXTINF:-1,Second\n#EXTINF:-1,Third\nhttp://x'])
('keeps the valid channels around an unfinished entry and marks the list incomplete %s', async tail => {
  vi.stubGlobal('window', {});
  vi.stubGlobal('fetch', async () => new Response(valid + tail));
  for (const parsed of [await fetchAndParseM3U('http://example.invalid', 's'), parseM3U(valid + tail, 's')]) {
    expect(parsed.channels.map(c => c.name)).toEqual(tail.endsWith('http://x') ? ['First', 'Third'] : ['First']);
    expect([parsed.channels.incomplete, parsed.categories.incomplete]).toEqual([true, true]);
  }
});

it.each([
  ['a second URL', 'http://example.invalid/b\n'],
  ['an entry without a comma', '#EXTINF:-1 tvg-id="b"\nhttp://example.invalid/b\n'],
])('marks a list with %s incomplete', (_name, tail) => {
  const { channels } = parseM3U(valid + tail, 's');
  expect(channels.map(c => c.name)).toEqual(['First']);
  expect(channels.incomplete).toBe(true);
});

it.each(['udp://@239.0.0.1:1234', 'rtsp://example.invalid/b', 'rtp://@239.0.0.1:1234'])(
  'skips an entry with the URL %s without calling the list incomplete', url => {
    const { channels, categories } = parseM3U(`${valid}#EXTINF:-1,Second\n${url}\n#EXTINF:-1,Third\nhttp://x/c`, 's');
    expect(channels.map(c => c.name)).toEqual(['First', 'Third']);
    expect([channels.incomplete, categories.incomplete]).toEqual([undefined, undefined]);
  });

it('rejects partial HTTP even with complete entries', async () => {
  vi.stubGlobal('window', {});
  vi.stubGlobal('fetch', async () => new Response(valid, { status: 206 }));
  await expect(fetchAndParseM3U('http://example.invalid', 's')).rejects.toThrow('Unexpected reply');
});
