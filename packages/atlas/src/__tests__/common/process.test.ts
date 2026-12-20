import { ProcessProbe } from '#src/common/process';
import { describe, expect, test } from 'bun:test';

describe('ProcessProbe.isAlive', () => {
  test('this process is alive', () => {
    expect(ProcessProbe.isAlive({ pid: process.pid })).toBe(true);
  });

  test('a pid no system gives out is not', () => {
    expect(ProcessProbe.isAlive({ pid: 2 ** 31 - 1 })).toBe(false);
  });
});
