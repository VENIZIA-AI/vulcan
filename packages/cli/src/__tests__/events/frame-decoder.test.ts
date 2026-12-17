import { describe, expect, test } from 'bun:test';
import { FrameDecoder, Frames } from '../../transports/frames.ts';

const MAX = 4096;

/** Every frame of `chunks`, as text. */
const read = (decoder: FrameDecoder, chunks: Buffer[]): string[] => {
  const frames: string[] = [];

  for (const chunk of chunks) {
    let left = chunk;

    for (;;) {
      const got = decoder.read({ chunk: left, max: MAX });

      if (got === undefined || 'isTooLong' in got) {
        break;
      }

      frames.push(got.frame.toString('utf8'));
      left = got.rest;
    }
  }

  return frames;
};

describe('the frames of a stream', () => {
  const stream = Buffer.concat([Frames.encode({ body: { n: 1 } }), Frames.encode({ body: 'two' })]);
  const expected = ['{"n":1}', '"two"'];

  test.each([
    ['one chunk', [stream]],
    [
      'a byte at a time',
      [...stream].map((byte) => {
        return Buffer.from([byte]);
      }),
    ],
    ['a split inside a length', [stream.subarray(0, 2), stream.subarray(2)]],
  ])('are read from %s', (_, chunks) => {
    expect(read(new FrameDecoder(), chunks)).toEqual(expected);
  });

  // Nothing of a chunk is kept as it came: what is held is the one buffer of the frame.
  test('are copied out of their chunks, so a chunk can be used again', () => {
    const decoder = new FrameDecoder();
    const first = Buffer.from(stream.subarray(0, 6));

    read(decoder, [first]);
    first.fill(0);

    expect(read(decoder, [stream.subarray(6)])).toEqual(expected);
  });

  test('say they are in the middle of one from its first byte to its last', () => {
    const decoder = new FrameDecoder();
    const frame = Frames.encode({ body: 1 });

    expect(decoder.isMidFrame).toBe(false);
    read(decoder, [frame.subarray(0, 1)]);
    expect(decoder.isMidFrame).toBe(true);
    read(decoder, [frame.subarray(1)]);
    expect(decoder.isMidFrame).toBe(false);
  });

  test('are refused by their length alone', () => {
    const length = Buffer.alloc(4);

    length.writeUInt32BE(MAX + 1);

    expect(new FrameDecoder().read({ chunk: length, max: MAX })).toEqual({ isTooLong: true });
  });

  test('may be empty', () => {
    expect(read(new FrameDecoder(), [Buffer.alloc(4)])).toEqual(['']);
  });
});
