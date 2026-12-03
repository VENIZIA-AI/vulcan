/** One thing under `.agents/local/`: a child of one of its directories, or the profile file. */
export interface ILocalEntry {
  scope: string;
  name: string;
  /** Where it is, relative to `.agents/local/`: `tmp/job-1`, or a bare name for a stray folder. */
  where: string;
  path: string;
  bytes: number;
  ageMs: number;
  /** Newest modification time under the path, from the scan; the re-check compares it before removal. */
  newestAt: number;
  state: string;
  /** Whether `clean` may remove it when its scope is chosen. */
  removable: boolean;
  isSymlink: boolean;
  /** A registered git worktree: removed with `git worktree remove`, its entry in git going with it. */
  registered: boolean;
  /** A day file of an event log outside `.agents/local`: listed but never removed, because the folder may be shared. */
  outside?: boolean;
  note: string;
}
