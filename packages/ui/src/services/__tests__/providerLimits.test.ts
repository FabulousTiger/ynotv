import { describe, expect, it } from 'vitest';
import { mergeProviderLimits } from '../providerLimits';

describe('mergeProviderLimits', () => {
  it('prefers the stored provider/override value in sourcesMeta over source.max_connections', () => {
    const merged = mergeProviderLimits(
      [{ id: 'a', max_connections: 5 }, { id: 'b' }],
      [{ source_id: 'a', max_connections: '1' }, { source_id: 'b', max_connections: 2 }],
    );
    expect(merged).toEqual([{ id: 'a', max_connections: 1 }, { id: 'b', max_connections: 2 }]);
  });

  it('falls back to source.max_connections when meta is missing, zero or garbage', () => {
    const merged = mergeProviderLimits(
      [{ id: 'a', max_connections: 3 }, { id: 'b', max_connections: '2' }, { id: 'c', max_connections: 4 }],
      [{ source_id: 'b', max_connections: '0' }, { source_id: 'c', max_connections: 'n/a' }],
    );
    expect(merged).toEqual([
      { id: 'a', max_connections: 3 },
      { id: 'b', max_connections: 2 },
      { id: 'c', max_connections: 4 },
    ]);
  });

  it('gives no entry (unlimited) when nothing positive is known', () => {
    const merged = mergeProviderLimits(
      [{ id: 'a' }, { id: 'b', max_connections: 0 }, { id: 'c', max_connections: -1 }, { id: 'd', max_connections: 1.5 }],
      [{ source_id: 'a', max_connections: null }],
    );
    expect(merged).toEqual([]);
  });
});
