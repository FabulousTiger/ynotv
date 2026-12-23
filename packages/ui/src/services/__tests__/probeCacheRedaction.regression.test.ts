// Regression (audit S6): the persisted probe cache must not keep stream URLs from error texts.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { sanitizeProbeCache, slimResult } from '../probeCache';
import type { ProbeChannelResult } from '../stream-probe';

const result = (error_reason?: string): ProbeChannelResult => ({
  stream_id: '1', source_id: 'a', name: 'One', url: 'http://h/live/alice/hunter2/1.ts', status: 'dead', error_reason,
});

describe('probe cache error text', () => {
  it('drops stream URLs and is stable', () => {
    const secret = fc.stringMatching(/^[A-Za-z0-9!$()*+,.:;=@_~-]{6,16}$/).map((s) => `zz${s}`);
    fc.assert(fc.property(secret, fc.constantFrom('http', 'https', 'rtsp'), (password, scheme) => {
      const reason = `error sending request for url (${scheme}://h:80/live/u/${password}/1.ts): reset`;
      const slim = slimResult(result(reason));
      expect(slim.error_reason).not.toContain(password);
      expect(slim.error_reason).toContain('error sending request for url (<url>');
      expect(slimResult(slim)).toEqual(slim);
    }));
  });

  it('keeps plain reasons and a missing reason', () => {
    expect(slimResult(result('HTTP Error 404')).error_reason).toBe('HTTP Error 404');
    expect(slimResult(result()).error_reason).toBeUndefined();
  });

  it('cleans entries that an earlier version saved', () => {
    const now = Date.now();
    const saved = { entries: { 'a::1': { at: now, result: result('failed: http://h/alice/hunter2/1') } }, log: [] };
    expect(JSON.stringify(sanitizeProbeCache(saved, now))).not.toContain('hunter2');
  });
});
