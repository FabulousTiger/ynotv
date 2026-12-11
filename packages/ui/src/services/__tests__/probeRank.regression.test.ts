import { expect, it } from 'vitest';
import { bucketOf, deadReason, hasVideoInfo } from '../probeRank';
import type { ProbeChannelResult } from '../stream-probe';

const alive: ProbeChannelResult = { source_id: 'source', stream_id: 'stream', name: 'Channel', url: '', status: 'alive' };

it('puts a reachable stream with only audio and overall bitrate in the dead bucket', () => {
  const audioOnly = { ...alive, audio_codec: 'aac', audio_bitrate_kbps: 128, bitrate_kbps: 128 };
  expect(hasVideoInfo(audioOnly)).toBe(false);
  expect(bucketOf(audioOnly)).toBe('dead');
  expect(deadReason(audioOnly)).toBe('no-video-info');
});

it.each([{ height: 720 }, { fps: 25 }, { video_codec: 'h264' }, { video_bitrate_kbps: 500 }])(
  'ranks a reachable stream with video information %j',
  (video) => expect(bucketOf({ ...alive, ...video })).toBe('ranked')
);

it('reports short codes for no signal, blocked, transient, and other dead results', () => {
  expect(deadReason({ ...alive, video_bitrate_kbps: 99 })).toBe('no-signal');
  expect(deadReason({ ...alive, status: 'geoblocked' })).toBe('blocked');
  expect(deadReason({ ...alive, status: 'dead', error_reason: 'Connection refused or unreachable' })).toBe('transient');
  expect(deadReason({ ...alive, status: 'dead' })).toBe('dead');
});
