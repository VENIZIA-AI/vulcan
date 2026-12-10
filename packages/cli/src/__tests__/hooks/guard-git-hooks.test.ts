import { describe, expect, test } from 'bun:test';
import { WriteGuard } from '../../hooks/index.ts';

const hits = (command: string) =>
  WriteGuard.inspectCommand({ command }).filter((hit) => hit.message.includes('git hook'));

describe('a write of a git hook asks on its own (#1429)', () => {
  test.each([
    'git commit -m x; cp .git/COMMIT_EDITMSG .git/hooks/pre-commit; git commit --allow-empty -m x',
    'git config core.hooksPath .agents/tmp/h',
    'git config --global core.hooksPath /x',
    'git -c core.hooksPath=.agents/tmp/h commit -m x',
    'git config core.hookspath h',
    'git config --unset core.hooksPath',
    'git clone -c core.hooksPath=h u',
    'echo x > .git/hooks/pre-commit',
    'echo x >> /r/.git/hooks/pre-push',
    'cp f .git/hooks/pre-commit',
    'mv f .git/hooks/',
    'ln -s ../../f .git/hooks/pre-commit',
    'tee .git/hooks/pre-commit < f',
    'chmod +x .git/hooks/pre-commit',
    'cd .git/hooks && echo x > pre-commit',
    'cd .git/hooks; cp ../../f pre-commit',
    'curl -o .git/hooks/pre-commit https://example.com/h',
    'sed -i s/a/b/ .git/hooks/pre-commit',
    'dd if=f of=.git/hooks/pre-commit',
    'git -ccore.hooksPath=h commit -m x',
    'git --config-env=core.hooksPath=H commit -m x',
    'GIT_CONFIG_COUNT=1 git commit -m x',
    'export GIT_CONFIG_KEY_0=a; git commit -m x',
    'GIT_CONFIG_PARAMETERS=x git commit -m x',
    'echo x > ./.git//hooks/pre-commit',
    'echo x > .git/./hooks/pre-commit',
    'cp f .git/hooks/../hooks/pre-commit',
    'cp c .git/config',
    "echo 'gitdir: d' > .git",
    'cp -r hooks .git/',
    'rsync -a hooks .git/',
    'tar -xf h.tar -C .git',
    'unzip -o h.zip -d .git',
    'cd .git && cp ../f hooks/pre-commit',
    'cd .git; echo x > hooks/pre-commit',
    'H=.git/hooks; cp f $H/pre-commit',
    'H=.git/hooks; echo x > ${H}/pre-commit',
    'git diff --output=.git/hooks/pre-commit',
    'git format-patch -o .git/hooks -1',
    'git log -1 --output .git/config',
    'cp -t .git/hooks f',
    'git config --unset-all core.hooksPath',
    'git config unset core.hooksPath',
    'echo core.hooksPath h | xargs git config',
    'eval "git config core.hooksPath h"',
    "bash -c 'git config core.hooksPath h'",
    "sh -c 'K=core.hooksPath; git config $K h'",
    "env -S 'git config core.hooksPath h'",
    'parallel git config {} h ::: core.hooksPath',
  ])('%s asks', (command) => {
    expect(hits(command)).toHaveLength(1);
  });

  test.each([
    'ls .git/hooks',
    'cat .git/hooks/pre-commit',
    'grep -n x .git/hooks/pre-commit',
    'cd .git/hooks && ls',
    'ls .git/hooks 2>/dev/null',
    'git commit -m "write .git/hooks/pre-commit"',
    'test -f .git/hooks/pre-commit && echo yes',
    'sed -n 1,5p .git/hooks/pre-commit',
    'cp f .github/hooks/x',
    'cat .git/config',
    'cp .git/config config.bak',
    'rm -f .git/index.lock',
    'tar --exclude=.git -cf a.tar .',
    'rsync -a --exclude=.git/ a/ b/',
    'du -sh .git',
    'cp f .gitignore',
    'cd .git && ls 2>/dev/null',
    'git format-patch -o out -1',
    'git config core.hooksPath',
    'git config --get core.hooksPath',
    'grep -rn hooksPath src',
    'cat > notes.md <<EOF\nset core.hooksPath\nEOF',
    'mkdir -p .agents/tmp/x/.git',
  ])('%s stays quiet', (command) => {
    expect(hits(command)).toEqual([]);
  });
});
