import { describe, expect, test } from 'bun:test';
import { WriteGuard } from '../../hooks/index.ts';

const hits = (command: string) => {
  return WriteGuard.inspectCommand({ command }).filter((hit) => {
    return hit.message.includes('git hook');
  });
};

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
    'git config include.path ../h.cfg',
    'git config includeIf.gitdir:./.path h.cfg',
    'git config --global "includeif.onbranch:x.path" h',
    'git -c include.path=h.cfg commit -m x',
    'GIT_CONFIG_GLOBAL=g.cfg git commit -m x',
    'export GIT_CONFIG_SYSTEM=g.cfg; git commit -m x',
    'GIT_CONFIG=g.cfg git commit -m x',
    'GIT_DIR=d git commit -m x',
    'env GIT_DIR=d git commit -m x',
    'export GIT_COMMON_DIR=d; git commit -m x',
    'git --git-dir=d commit -m x',
    'git --git-dir d commit -m x',
    'git init --template=t',
    'git init --template t',
    'git clone --template=t https://e.com/r.git d',
    'git config init.templateDir t',
    'GIT_TEMPLATE_DIR=t git init',
    'cp f $(git rev-parse --git-path hooks)/pre-commit',
    'cp f "$(git rev-parse --git-dir)/hooks/pre-commit"',
    'H=$(git rev-parse --git-common-dir); echo x > $H/hooks/pre-commit',
    'ln -s .git g; cp f g/hooks/pre-commit',
    'ln -s "$PWD/.git" g',
    'lefthook install',
    'npx lefthook install',
    'pre-commit install',
    'pre-commit install --hook-type commit-msg',
    'lefthook add pre-commit',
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
    'git commit -m "set core.hooksPath"',
    'git commit -am "drop include.path"',
    'git commit --message="init.templateDir note"',
    'git tag -a v1 -m "hooksPath"',
    'git notes add -m "core.hookspath"',
    'git commit --template=msg.txt',
    'git config --get include.path',
    'GIT_CONFIG_GLOBAL=/dev/null git commit -m x',
    'GIT_CONFIG_NOSYSTEM=1 git status',
    'cat "$(git rev-parse --git-dir)/HEAD"',
    'd=$(git rev-parse --git-dir); ls $d',
    'pip install pre-commit',
    'pre-commit run --all-files',
    'lefthook run pre-commit',
  ])('%s stays quiet', (command) => {
    expect(hits(command)).toEqual([]);
  });
});

describe('more spellings of the same changes ask (#1438 review)', () => {
  test.each([
    'git init --templ=tpl',
    'git clone --templ=tpl u r',
    'git init --separate-git-dir=sep .',
    'git init --sep sep',
    'cp f "$(git rev-parse --absolute-git-dir)/hooks/pre-commit"',
    'cp f "$(git rev-parse --git-path ./hooks)/pre-commit"',
    'cp f `git rev-parse --absolute-git-dir`/hooks/pre-commit',
    'git --git-dir=d commit -am x -- rev-parse',
    'git --git-dir=d checkout rev-parse',
    'bun node_modules/.bin/lefthook install',
    'bun x lefthook install',
    'bun --cwd d lefthook install',
    'python3 -m pre_commit install',
    'uvx pre-commit install',
    'pipx run pre-commit install',
    'pnpm exec lefthook install',
    'husky',
    'bun node_modules/.bin/husky',
    'prek install',
    'overcommit --install',
    'echo x > .gi?/hooks/pre-commit',
    'cp f .gi*/hooks/pre-commit',
    'ln -s .gi? g',
    'cd .g* && echo x > config',
  ])('%s asks', (command) => {
    expect(WriteGuard.inspectCommand({ command }).length).toBeGreaterThan(0);
  });

  test.each([
    'bun add -d husky',
    'bun remove lefthook',
    'lefthook run pre-commit',
    'pre-commit run --all-files',
    'python3 -m pre_commit run -a',
    'cat .husky/pre-commit',
    'echo x > .gitignore',
    'echo x > .git*ignore',
    'cp .env* d/',
    'git --git-dir=d rev-parse HEAD',
    'ls .*',
    'git commit --template=msg.txt',
  ])('%s stays quiet', (command) => {
    expect(WriteGuard.inspectCommand({ command })).toEqual([]);
  });
});

test.each(["sed -i 's/a/b/' .git/config", "sed -i -e 's/a/b/' .git/config"])(
  '%s asks',
  (command) => {
    expect(WriteGuard.inspectCommand({ command }).length).toBeGreaterThan(0);
  },
);

test.each(["sed -i 's/.*/x/' a.ts", "sed -i -E '202s/.*/y/' src/a.ts"])(
  '%s stays quiet',
  (command) => {
    expect(WriteGuard.inspectCommand({ command })).toEqual([]);
  },
);

test.each([
  'cp f "$(git -C "$(pwd)" rev-parse --git-dir)/hooks/pre-commit"',
  'd=$(git -C "$(pwd)" rev-parse --git-dir); cp f "$d/hooks/pre-commit"',
  'sed -i -es/a/b/ .git/config',
  'sed -i --expr=s/a/b/ .git/config',
  'sed -i --ex=s/a/b/ .git/config',
  'sed -i -fx.sed .git/config',
  'git --config-env user.x=X init --template=tpl',
])('%s asks (last round)', (command) => {
  expect(WriteGuard.inspectCommand({ command }).length).toBeGreaterThan(0);
});

test.each([
  "python3 - <<'E'\nprint('the `rev-parse` docs')\nE\necho x > d/$t.txt",
  'echo "\\`rev-parse\\` docs" > d/$x.md',
  "sed -i --follow-symlinks 's/.*/x/' a.ts",
])('%s stays quiet (last round)', (command) => {
  expect(WriteGuard.inspectCommand({ command })).toEqual([]);
});
