import { ConstClass } from '../../../common/types.ts';

/** The agents one guard process answers for; the first argument of `base/hooks/guard.ts`. */
export class GuardAgents extends ConstClass {
  static readonly CLAUDE = 'claude';
  static readonly ANTIGRAVITY = 'antigravity';
  static readonly CODEX = 'codex';
  static readonly OMP = 'omp';
}

/** The tool a call is to the guards, whatever the agent calls it: the Claude names. */
export class GuardTools {
  static readonly BASH = 'Bash';
  static readonly WRITE = 'Write';
  static readonly EDIT = 'Edit';
  static readonly MULTI_EDIT = 'MultiEdit';
  static readonly NOTEBOOK_EDIT = 'NotebookEdit';
  /** The tools that write a file; each names it. */
  static readonly FILE = new Set<string>([
    GuardTools.WRITE,
    GuardTools.EDIT,
    GuardTools.MULTI_EDIT,
    GuardTools.NOTEBOOK_EDIT,
  ]);
}
