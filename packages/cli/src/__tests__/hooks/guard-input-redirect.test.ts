import { describe, expect, test } from 'bun:test';
import { GitGuard, ShellParser, WriteGuard } from '../../hooks/index.ts';

// A redirect may stand anywhere in a simple command, and the file of `<` is no word of it: bash runs
// `kubectl < /dev/null apply` as `kubectl apply`.

describe('the file of an input redirect is no word of the command', () => {
  const wordsOf = (command: string) => {
    return ShellParser.parseChecked({ command }).commands[0]?.words;
  };

  test.each([
    ['vulcan config < /dev/null format', ['vulcan', 'config', 'format']],
    ['vulcan config 0< /dev/null format', ['vulcan', 'config', 'format']],
    ['kubectl </dev/null apply -f x', ['kubectl', 'apply', '-f', 'x']],
    ['cat < notes.txt', ['cat']],
    ['sort <> notes.txt', ['sort']],
  ])('%s', (command, words) => {
    expect(wordsOf(command)).toEqual(words);
  });

  test.each([
    'kubectl < /dev/null apply -f x',
    'docker < /dev/null compose up',
    'docker compose < /dev/null up',
    'psql < /dev/null -c "drop table x"',
  ])('%s asks', (command) => {
    expect(WriteGuard.inspectCommand({ command }).length).toBeGreaterThan(0);
  });

  test('git < /dev/null push --force is seen', () => {
    const hits = GitGuard.inspect({
      command: 'git < /dev/null push --force',
      cwd: '/p',
      run: () => {
        return undefined;
      },
    });

    expect(hits.length).toBeGreaterThan(0);
  });
});

// Every redirect operator and its operand are skipped as bash reads them, or a later word is read as the action.
describe('no part of a redirect is a word of the command', () => {
  const wordsOf = (command: string) => {
    return ShellParser.parseChecked({ command }).commands[0]?.words;
  };

  test.each([
    'git <&00 push --force',
    'git <& 0 push --force',
    'git <&$FD push --force',
    'git <&-push --force',
    'git <& -push --force',
    'git >&-push --force',
    'git >& - push --force',
    'git 2>&-push --force',
    'git {fd}</dev/null push --force',
    'git {fd}>/dev/null push --force',
    'git {fd}<&- push --force',
    'git < <(echo) push --force',
    'git > >(cat) push --force',
    'git 2> >(cat) push --force',
    'git &> >(cat) push --force',
    'git >| >(cat) push --force',
    'git <> <(echo) push --force',
    'git >&>(cat) push --force',
    'git <<< <(echo) push --force',
    'git <<<<(echo) push --force',
    'git < \\\n /dev/null push --force',
    'git <\\\n&0 push --force',
    'git <<< \\\n x push --force',
    'git > \\\n >(cat) push --force',
  ])('%j', (command) => {
    expect(wordsOf(command)).toEqual(['git', 'push', '--force']);
  });

  test.each(['git < <(git push --force) status', 'cat <&$(git push --force)'])(
    '%s reads the command inside',
    (command) => {
      const commands = ShellParser.parseChecked({ command }).commands;

      expect(
        commands.map((one) => {
          return one.words;
        }),
      ).toContainEqual(['git', 'push', '--force']);
    },
  );
});

// `${x@P}` runs the commands in the value of `x`, in the operand of a redirect too.
describe('a prompt expansion in a redirect is not read as plain text', () => {
  test.each([
    'cat < ${x@P}',
    'cat < "${x@P}"',
    'cat > ${x@P}',
    'cat <&${x@P}',
    'cat <<< ${x@P}',
    'cat <<< "${x@P}"',
    '< ${x@P}',
    '(true) <<< ${x@P}',
  ])('%s', (command) => {
    expect(ShellParser.parseChecked({ command }).hasUnknownProgram).toBe(true);
  });
});

// The body of a heredoc fed to a shell is a script, wherever the redirects of that command stand.
describe('a redirect does not hide the shell a heredoc is fed to', () => {
  test.each([
    'bash 2>&1',
    'bash >&-',
    '>&-bash',
    '<&-bash',
    '<& 0 bash',
    'bash &>/dev/null',
    'bash &>> log.txt',
    'bash >|log.txt',
    '{fd}</dev/null bash',
    '{fd}>log.txt bash',
    'bash < <(echo)',
    'bash > >(cat)',
    // A shell with no input of its own reads a standard input the line does not show: it asks, whatever cat reads.
    'bash > >(cat) | cat',
    'bash <<< <(echo)',
    'true && bash 2>&1',
  ])('%s <<EOF', (program) => {
    const hits = GitGuard.inspect({
      command: `${program} <<EOF\ngit push --force\nEOF`,
      cwd: '/p',
      run: () => {
        return undefined;
      },
    });

    expect(hits.length).toBeGreaterThan(0);
  });

  test.each(['cat 2>&1', 'cat >&2', 'bash -c true & cat', 'bash x | cat'])(
    '%s <<EOF keeps the body as data',
    (program) => {
      const hits = GitGuard.inspect({
        command: `${program} <<EOF\ngit push --force\nEOF`,
        cwd: '/p',
        run: () => {
          return undefined;
        },
      });

      expect(hits).toEqual([]);
    },
  );
});

describe('a database client keeps every word of its own', () => {
  test.each([
    'sqlite3 < x.db x.db ".read e.sql" <<EOF\nEOF',
    'sqlite3 x.db ".read e.sql" < x.db <<EOF\nEOF',
  ])('%j asks', (command) => {
    expect(WriteGuard.inspectCommand({ command }).length).toBeGreaterThan(0);
  });
});

describe('ordinary redirects and process substitutions stay quiet', () => {
  test.each([
    'diff <(sort a.txt) <(sort b.txt)',
    'exec > >(tee -a build.log) 2>&1',
    'while read -r line; do echo "$line"; done < <(git status --short)',
    'make test 2> >(grep -v warning >&2)',
    'exec {fd}>lock.txt',
  ])('%s', (command) => {
    const parsed = ShellParser.parseChecked({ command });

    expect(parsed.isUncertain || parsed.hasUnknownProgram).toBe(false);
    expect(WriteGuard.inspectCommand({ command })).toEqual([]);
  });
});

// Bash removes a backslash-newline before it reads an operator, so one may split any of them.
describe('a backslash-newline inside a redirect changes nothing', () => {
  const join = '\\\n';

  const hitsOf = (command: string) => {
    return [
      ...GitGuard.inspect({
        command,
        cwd: '/p',
        run: () => {
          return undefined;
        },
      }),
      ...WriteGuard.inspectCommand({ command }),
    ];
  };

  test.each([
    `git &${join}>/dev/null push --force`,
    `git &${join}>>/dev/null push --force`,
    `kubectl &${join}>/dev/null apply -f x`,
    `docker &${join}>/dev/null compose up`,
    `echo $(git &${join}>/dev/null push --force)`,
    `git < <${join}(echo) push --force`,
    `git > >${join}(cat) push --force`,
    `git <<< <${join}(echo) push --force`,
    `bash &${join}>/dev/null <<EOF\ngit push --force\nEOF`,
    `bash >${join}&2 <<EOF\ngit push --force\nEOF`,
    `bash <${join}&0 <<EOF\ngit push --force\nEOF`,
    `bash >${join}|f <<EOF\ngit push --force\nEOF`,
    `sh 2>${join}&1 <<EOF\nkubectl apply -f x\nEOF`,
    `bash < <${join}(echo) <<EOF\ngit push --force\nEOF`,
    `bash 2> >${join}(cat) <<EOF\ngit push --force\nEOF`,
  ])('%j is seen', (command) => {
    expect(hitsOf(command).length).toBeGreaterThan(0);
  });

  test(`vulcan config keeps its action across the split`, () => {
    const command = `vulcan config &${join}>/dev/null format`;

    expect(ShellParser.parseChecked({ command }).commands[0]?.words).toEqual([
      'vulcan',
      'config',
      'format',
    ]);
  });
});

describe('a backslash-newline inside `<<<` keeps the text a shell is fed', () => {
  const join = '\\\n';

  test.each([
    `bash <<${join}< 'git push --force'`,
    `bash <${join}<${join}< 'git push --force'`,
    `bash <<${join}${join}< 'git push --force'`,
    `sh <<${join}< 'kubectl apply -f x'`,
  ])('%j is seen', (command) => {
    const hits = [
      ...GitGuard.inspect({
        command,
        cwd: '/p',
        run: () => {
          return undefined;
        },
      }),
      ...WriteGuard.inspectCommand({ command }),
    ];

    expect(hits.length).toBeGreaterThan(0);
    expect(ShellParser.parseChecked({ command }).commands[0]?.input?.texts.length).toBe(1);
  });
});

// Bash joins a split `$(` before it reads it, inside double quotes and in a heredoc body too.
describe('a substitution split by a backslash-newline is read', () => {
  const join = '\\\n';

  const hitsOf = (command: string) => {
    return [
      ...GitGuard.inspect({
        command,
        cwd: '/p',
        run: () => {
          return undefined;
        },
      }),
      ...WriteGuard.inspectCommand({ command }),
    ];
  };

  test.each([
    `echo "$${join}(git push --force)"`,
    `echo "$${join}${join}(git push --force)"`,
    `x="$${join}(kubectl apply -f x)"`,
    `cat <<EOF\n$${join}(git push --force)\nEOF`,
    `cat <${join}<< "$${join}(kubectl apply -f x)"`,
    `cat <<${join}< "$${join}(kubectl apply -f x)"`,
    `cat <<<${join} "$${join}(kubectl apply -f x)"`,
  ])('%j is seen', (command) => {
    expect(hitsOf(command).length).toBeGreaterThan(0);
  });

  test.each([`echo '$${join}(git push --force)'`, `cat <<'EOF'\n$${join}(git push --force)\nEOF`])(
    '%j stays text',
    (command) => {
      expect(hitsOf(command)).toEqual([]);
    },
  );

  test(`a split \`\${x@P}\` is seen`, () => {
    const command = `echo "$${join}{x@P}"`;

    expect(ShellParser.parseChecked({ command }).hasUnknownProgram).toBe(true);
  });
});
