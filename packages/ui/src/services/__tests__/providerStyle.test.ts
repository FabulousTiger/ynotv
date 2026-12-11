import { expect, it } from 'vitest';
import { isValidHexColor, PROVIDER_PALETTE, providerTagStyle, resolveProviderColor } from '../providerStyle';

it('provides eight distinct hex colors beginning with orange and cyan', () => {
  expect(PROVIDER_PALETTE.slice(0, 2)).toEqual(['#f97316', '#06b6d4']);
  expect(new Set(PROVIDER_PALETTE).size).toBe(8);
  expect(PROVIDER_PALETTE.every(isValidHexColor)).toBe(true);
});

it('uses valid overrides and wraps the palette by source order', () => {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'];
  expect(resolveProviderColor('a', { a: '#AABBCC' }, ids)).toBe('#AABBCC');
  expect(resolveProviderColor('b', { b: '#abc' }, ids)).toBe('#06b6d4');
  expect(resolveProviderColor('i', undefined, ids)).toBe('#f97316');
});

it('assigns an unknown source a stable palette color regardless of known source order', () => {
  const color = resolveProviderColor('unknown', undefined, ['a', 'b']);
  expect(PROVIDER_PALETTE).toContain(color);
  expect(resolveProviderColor('unknown', {}, ['b', 'a', 'c'])).toBe(color);
  expect(providerTagStyle(color)).toEqual({ '--c': color });
});

it('rejects non-hex and malformed CSS colors', () => {
  for (const color of ['red', '#123', '#12345678', '#12345g', '#123456\n', undefined]) {
    expect(isValidHexColor(color)).toBe(false);
  }
});
