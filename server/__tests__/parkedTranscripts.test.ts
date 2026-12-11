/** custom: a transcript the user sent away stays out until it grows. */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { describe, expect, it } from 'vitest';

import { isParkedTranscript, parkTranscript } from '../src/fileWatcher.js';

describe('parked transcripts', () => {
  it('blocks an unchanged transcript and releases one that grew', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'park-'));
    const file = path.join(dir, 's.jsonl');
    fs.writeFileSync(file, '{"type":"user"}\n');
    expect(isParkedTranscript(file)).toBe(false);

    parkTranscript(file);
    expect(isParkedTranscript(file)).toBe(true);
    fs.utimesSync(file, new Date(), new Date()); // touched, not written
    expect(isParkedTranscript(file)).toBe(true);

    fs.appendFileSync(file, '{"type":"assistant"}\n');
    expect(isParkedTranscript(file)).toBe(false);
    expect(isParkedTranscript(file)).toBe(false); // released for good
  });

  it('releases a transcript that is gone', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'park-'));
    const file = path.join(dir, 's.jsonl');
    fs.writeFileSync(file, 'x\n');
    parkTranscript(file);
    fs.rmSync(file);
    expect(isParkedTranscript(file)).toBe(false);
  });
});
