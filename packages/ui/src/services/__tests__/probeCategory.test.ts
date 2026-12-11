import { expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { categoryFieldsFor, quickProbeChannel } from '../stream-probe';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

it('passes the first stored JSON category and its lookup name through a quick probe', async () => {
  vi.mocked(invoke).mockResolvedValueOnce({ status: 'dead' });
  const result = await quickProbeChannel({
    source_id: 'source', stream_id: 'stream', name: 'Channel', direct_url: 'https://example.com/live',
    category_ids: '[12,34]',
  }, { categoryNames: { '12': 'Sports', '34': 'News' } });
  expect(result).toMatchObject({ category_id: '12', category_name: 'Sports' });
});

it.each([{ category_ids: [12, 34] }, { category_ids: ['12', '34'] }, { category_ids: '[12,34]' }])('reads the first category from %j', ({ category_ids }) => {
  expect(categoryFieldsFor({ category_ids })).toEqual({ category_id: '12' });
});

it.each([undefined, [], '[]', '', 'garbage'].map((category_ids) => ({ category_ids })))('omits missing or invalid categories from %j', ({ category_ids }) => {
  expect(categoryFieldsFor({ category_ids })).toEqual({});
});
