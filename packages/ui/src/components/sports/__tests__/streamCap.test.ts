import { describe, expect, it } from 'vitest';
import { capStreams, STREAM_CAP } from '../StreamLanguage';

describe('capStreams', () => {
  const rows = Array.from({ length: 40 }, (_, i) => i);

  it('shows the first rows and counts the rest until expanded', () => {
    expect(capStreams(rows, false)).toEqual({ shown: rows.slice(0, STREAM_CAP), hidden: 40 - STREAM_CAP });
    expect(capStreams(rows, true)).toEqual({ shown: rows, hidden: 0 });
  });

  it('never folds the unfiltered list of 15', () => {
    expect(capStreams(rows.slice(0, 15), false).hidden).toBe(0);
  });
});
