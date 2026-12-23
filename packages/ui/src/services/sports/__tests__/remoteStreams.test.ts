import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { toRemoteStreams } from '../remoteStreams';
import { filterByLanguage } from '../channelLabels';

const WEB_SERVER = join(__dirname, '../../../../../app/src-tauri/src/web_server.rs');

/** The phone page's script, pulled out of the Rust template. */
function remoteScript(): string {
  const src = readFileSync(WEB_SERVER, 'utf-8');
  const start = src.indexOf('<script>') + '<script>'.length;
  return src.slice(start, src.indexOf('</script>', start));
}

function remoteFilter(): (streams: unknown[], groups: string[]) => Array<{ stream_id: string }> {
  const script = remoteScript();
  const from = script.indexOf('function filterRemoteStreams');
  const body = script.slice(from, script.indexOf('function toggleSportsLang', from));
  return new Function(`${body}; return filterRemoteStreams;`)();
}

const ch = (id: string, language: string, matchScore: number, matchReason: string, languageReserve?: boolean) =>
  ({ stream_id: id, name: id, language, region: language === 'en' ? 'gb' : 'no', matchScore, matchReason, languageReserve } as any);

describe('phone remote streams', () => {
  const ranked = [
    ch('vsport', 'no', 1060, 'TV NO'),
    ch('sky', 'en', 1020, 'TV GB'),
    ch('ss1', 'en', 520, 'ZA', true),
    ch('ss2', 'en', 520, 'ZA', true),
    ch('nbc', 'en', 520, 'US', true),
  ];

  it('sends the language tag, group and reserve flag', () => {
    const rows = toRemoteStreams(ranked);
    expect(rows[1]).toMatchObject({ stream_id: 'sky', lang_tag: 'EN', lang_group: 'en', score: 1020, order: 0 });
    expect(rows[2].reserve).toBe(true);
    expect(rows[0].reserve).toBeUndefined();
  });

  it('the phone page filters in the same order as the app', () => {
    const filter = remoteFilter();
    const rows = toRemoteStreams(ranked);
    expect(filter(rows, []).map((r) => r.stream_id)).toEqual(['vsport', 'sky']);
    expect(filter(rows, ['en']).map((r) => r.stream_id)).toEqual(filterByLanguage(ranked, ['en']).map((r: any) => r.stream_id));
    expect(filter(rows, ['en']).map((r) => r.stream_id)).toEqual(['sky', 'ss1', 'nbc', 'ss2']);
  });

  it('escAttr gives back the exact value inside onclick="fn(\'...\')"', () => {
    const script = remoteScript();
    const from = script.indexOf('function escAttr');
    const escAttr: (s: string) => string = new Function(`${script.slice(from, script.indexOf('function showPairScreen', from))}; return escAttr;`)();
    // What the browser does to the attribute value before running it as JS.
    const unescapeHtml = (s: string) => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
    for (const value of ['Tom & "Jerry"', "it's \\ fine", 'line one\nline two\r\n', 'a &quot; b', '<b>x</b>', 'para\u2028sep']) {
      const attr = escAttr(value);
      expect(attr).not.toMatch(/["\n\r<>]/);
      expect(new Function(`return '${unescapeHtml(attr)}';`)()).toBe(value);
    }
  });

  it('the phone page script still parses', () => {
    expect(() => new Function(remoteScript())).not.toThrow();
  });
});
