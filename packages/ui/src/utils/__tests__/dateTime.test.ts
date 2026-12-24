import { describe, expect, it, vi } from 'vitest';
import fc from 'fast-check';

const lang = vi.hoisted(() => ({ language: 'en' }));
vi.mock('../../i18n', () => ({ default: lang }));

import { formatDate, formatTime } from '../dateTime';

// Differential test: the cached formatters must give exactly what toLocale*String gives.
const optionSets: (Intl.DateTimeFormatOptions | undefined)[] = [
  undefined,
  {},
  { hour: '2-digit', minute: '2-digit', hour12: true },
  { hour: '2-digit', minute: '2-digit', hour12: false },
  { hour: 'numeric', minute: '2-digit' },
  { month: 'numeric', day: 'numeric' },
  { weekday: 'short', month: 'short', day: 'numeric' },
  { weekday: 'long' },
  { year: 'numeric', month: 'long', day: 'numeric' },
  { timeStyle: 'short' },
  { dateStyle: 'medium' },
  { hour12: false },
  { timeZone: 'UTC' },
];
const locales = ['en', 'nb', 'de', 'fr', 'ar', 'zh-CN', 'hi'];

describe('formatTime / formatDate', () => {
  it('match toLocaleTimeString and toLocaleDateString', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: Date.UTC(2000, 0, 1), max: Date.UTC(2040, 0, 1) }),
        fc.constantFrom(...optionSets),
        fc.constantFrom(...locales),
        (ms, options, locale) => {
          lang.language = locale;
          const d = new Date(ms);
          // dateStyle is not allowed for toLocaleTimeString (and timeStyle for dates): both throw.
          const native = (f: () => string) => { try { return f(); } catch (e) { return `throws ${(e as Error).name}`; } };
          expect(native(() => formatTime(d, options))).toBe(native(() => d.toLocaleTimeString(locale, options)));
          expect(native(() => formatDate(d, options))).toBe(native(() => d.toLocaleDateString(locale, options)));
        }
      ),
      { numRuns: 400 }
    );
  });

  it('reuses one formatter instead of a new one per call (guide resize cost)', () => {
    lang.language = 'en';
    const spy = vi.spyOn(Date.prototype, 'toLocaleTimeString');
    const opts = { hour: '2-digit', minute: '2-digit', hour12: false } as const;
    for (let i = 0; i < 200; i++) formatTime(new Date(Date.UTC(2026, 0, 1, 0, i)), opts);
    expect(spy.mock.calls.length).toBeLessThanOrEqual(1);
    spy.mockRestore();
  });

  it('follows a language switch and handles an invalid date', () => {
    const d = new Date(Date.UTC(2026, 11, 26, 15, 0));
    lang.language = 'en';
    const en = formatTime(d, { hour: '2-digit', minute: '2-digit' });
    lang.language = 'de';
    expect(formatTime(d, { hour: '2-digit', minute: '2-digit' })).toBe(d.toLocaleTimeString('de', { hour: '2-digit', minute: '2-digit' }));
    expect(en).toBe(d.toLocaleTimeString('en', { hour: '2-digit', minute: '2-digit' }));
    expect(formatTime(new Date(NaN))).toBe('Invalid Date');
  });

  it('follows a system timezone change', () => {
    const saved = process.env.TZ;
    const d = new Date(Date.UTC(2026, 11, 26, 12, 30));
    const opts: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit' };
    lang.language = 'en-GB';
    try {
      for (const tz of ['Europe/Oslo', 'America/New_York', 'Europe/Oslo']) {
        process.env.TZ = tz;
        expect(formatTime(d, opts)).toBe(d.toLocaleTimeString('en-GB', opts));
        expect(formatDate(d, { weekday: 'long', hour: '2-digit' })).toBe(d.toLocaleDateString('en-GB', { weekday: 'long', hour: '2-digit' }));
      }
    } finally {
      process.env.TZ = saved;
      if (saved === undefined) delete process.env.TZ;
    }
  });
});
