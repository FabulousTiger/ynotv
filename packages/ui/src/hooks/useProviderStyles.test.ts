import { describe, expect, it } from 'vitest';
import { buildProviderStyles } from './useProviderStyles';
import { PROVIDER_PALETTE } from '../services/providerStyle';

describe('buildProviderStyles', () => {
  it('uses valid overrides and ignores invalid ones', () => {
    const styles = buildProviderStyles([
      { id: 'a', name: 'Alpha', tag_color: '#Aa33ff' },
      { id: 'b', name: 'Beta', tag_color: 'red' },
    ]);
    expect(styles.colorFor('a')).toBe('#Aa33ff');
    expect(styles.colorFor('b')).toBe(PROVIDER_PALETTE[1]);
    expect(styles.nameFor('a')).toBe('Alpha');
  });

  it('orders by display order, then name, and breaks equal-name ties consistently', () => {
    const sources = [
      { id: 'b', name: 'Alpha' },
      { id: 'z', name: 'Zulu', display_order: 0 },
      { id: 'j', name: 'Just ahead', display_order: 1 },
      { id: 'a', name: 'Alpha' },
    ];
    const ids = ['z', 'j', 'a', 'b'];
    expect(ids.map(buildProviderStyles(sources).colorFor)).toEqual(PROVIDER_PALETTE.slice(0, 4));
    expect(ids.map(buildProviderStyles([...sources].reverse()).colorFor)).toEqual(PROVIDER_PALETTE.slice(0, 4));
  });

  it('omits disabled and unknown providers and keeps local neutral', () => {
    const styles = buildProviderStyles([
      { id: 'disabled', name: 'Disabled', enabled: false, display_order: 0 },
      { id: 'local', name: 'Custom name', tag_color: '#ffffff' },
      { id: 'live', name: 'Live' },
    ]);
    expect(styles.nameFor('disabled')).toBeNull();
    expect(styles.nameFor('missing')).toBeNull();
    expect(styles.nameFor('local')).toBe('Local');
    expect(styles.colorFor('local')).toBe('#94a3b8');
    expect(styles.colorFor('live')).toBe(PROVIDER_PALETTE[0]);
  });
});
