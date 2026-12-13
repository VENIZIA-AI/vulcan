export class ProcessProbe {
  /** Whether a process with this id exists. */
  static isAlive(opts: { pid: number }): boolean {
    try {
      process.kill(opts.pid, 0);

      return true;
    } catch (error) {
      // EPERM: the process exists, under another user.
      return error instanceof Error && 'code' in error && error.code === 'EPERM';
    }
  }
}
