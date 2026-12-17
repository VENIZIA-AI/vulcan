import { describe, expect, test } from 'bun:test';
import { GitGuard, WriteGuard } from '../../hooks/index.ts';

describe('what xargs or parallel feed reaches a command however deep the script nests it (#1417)', () => {
  test.each([
    "echo x | xargs parallel 'kubectl {}' ::: apply",
    "echo x | xargs -n1 parallel 'kubectl {}' ::: apply",
    "xargs -I@ parallel 'kubectl {}' ::: @",
    'echo apply | xargs -I{} sh -c \'bash -c "kubectl {}"\'',
    'echo apply | xargs -I{} sh -c \'sh -c "kubectl $0" {}\'',
    'parallel "bash -c \'kubectl {}\'" ::: apply',
    'parallel \'sh -c "kubectl {}"\' ::: apply',
    'echo apply | xargs -I{} sh -c \'eval "kubectl {}"\'',
    "echo apply | xargs -I{} sh -c 'x=$(kubectl {})'",
    "echo apply | xargs -I{} sh -c 'x=`kubectl {}`'",
    "echo apply | xargs -I{} sh -c 'cat <(kubectl {})'",
    "echo apply | xargs -I{} sh -c 'echo kubectl {} | sh'",
    "echo apply | xargs -I{} su -c 'kubectl {}' root",
    "echo apply | xargs -I{} runuser -u u -c 'kubectl {}'",
    "echo apply | xargs -I{} flock /tmp/l -c 'kubectl {}'",
    "echo apply | xargs -I{} script -qec 'kubectl {}' /dev/null",
    "echo apply | xargs -I{} watch 'kubectl {}'",
    "parallel su -c 'kubectl {}' root ::: apply",
    "parallel flock /tmp/l -c 'kubectl {}' ::: apply",
    "echo kube | xargs -I Z sh -c 'Zctl apply'",
    'xargs -I Z env Zctl apply',
    'xargs -I Z nice Zctl apply',
    "xargs -I Z sh -c 'kubeZ apply'",
    "xargs -I Z bash -c 'Zctl delete pod x'",
    "xargs -I Z sh -c 'Zer compose up'",
    "xargs -I Z sh -c 'Zan config format'",
    'echo kube | xargs -I Z env Zctl apply',
  ])('%s asks', (command) => {
    expect(WriteGuard.inspectCommand({ command }).length).toBeGreaterThan(0);
  });

  test.each([
    'echo a | xargs -I c cat c',
    'echo hi | xargs -I e echo vulcan event add --summary e',
  ])('%s stays quiet', (command) => {
    expect(WriteGuard.inspectCommand({ command })).toEqual([]);
  });
});

describe('a git push that xargs or parallel give words asks (#1417)', () => {
  test.each([
    "echo --force | xargs -I{} sh -c 'git push {}'",
    "parallel sh -c 'git push {}' ::: --force",
    'echo --force | xargs git push',
    'echo +main | xargs git push origin',
  ])('%s asks', (command) => {
    const hits = GitGuard.inspect({
      command,
      cwd: '/p',
      run: () => {
        return undefined;
      },
    });

    expect(hits.length).toBeGreaterThan(0);
  });
});
