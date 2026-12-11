import { expect, it } from 'vitest';
import { formatProviderStatus } from '../providerStatus';

const translate = (key: string, counts?: { used: number; limit: number }) =>
  counts ? `${key} ${counts.used}/${counts.limit}` : key;

it('formats free, unlimited in-use and counted connections, including a running probe', () => {
  const active = { playing: [{ purpose: 'main' as const }], probing: true, free: true };
  expect(formatProviderStatus(undefined, undefined, 'en', translate).state).toBe('panelConnectionFree');
  expect(formatProviderStatus({ ...active, limit: null }, undefined, 'en', translate).state).toBe('panelConnectionInUse');
  expect(formatProviderStatus({ ...active, limit: 3 }, undefined, 'en', translate).state).toBe('panelConnectionCount 2/3');
});

it('formats valid last sync dates and omits unknown or invalid ones', () => {
  const iso = '2026-12-11T10:00:00Z';
  const formatter = new Intl.DateTimeFormat('en-GB', { dateStyle: 'short', timeStyle: 'short' });
  expect(formatProviderStatus(undefined, iso, 'en-GB', translate).synced).toBe(formatter.format(new Date(iso)));
  expect(formatProviderStatus(undefined, 'bad-date', 'en-GB', translate).synced).toBeUndefined();
});
