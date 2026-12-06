import { afterAll, describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SpawnUtility } from '@venizia/dev-configs/testing';
import {
  EventActor,
  EventActorNames,
  EventConstants,
  EventFlow,
  EventTypes,
  EventLog,
  EventSecrets,
  EventSettings,
  EventStore,
  EventText,
  VulzLogger,
} from '../../events/index.ts';
import { git } from '../helpers/git-repo.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

const NOW = Date.parse('2026-11-03T09:30:00.000Z');

/** A project folder whose manifest has the key the events are written under. */
const keyed = (): string =>
  createProject({
    files: {
      '.agents/local/vulcan.manifest.json': JSON.stringify({
        project: { key: 'ACME' },
        events: { log: true },
      }),
    },
  });
/** Pieces that, repeated, make a long line of names, separators, runs and prefixes for the redaction to read. */
const PIECES = [
  'key.',
  'key-',
  'a ',
  ' ',
  ':',
  '=',
  'a+',
  'aB+',
  'aB1',
  'ab',
  'a/',
  'eyJ-',
  'eyJa.',
  'eyJaaaaa.b',
  'Bearer ',
  'Basic ',
  'Basic a',
  '-----BEGIN A',
  '//',
  '//a:',
  '//a:@',
  '@b',
  'curl ',
  'curl -u a:',
  'mysql ',
  'mysql -p',
  '-p ',
  'sshpass -p ',
  'sshpass -v ',
  '--token ',
  '--key ',
  'Authorization: ',
  'Authorization: x ',
  'aws=',
  'aws_',
  'secret_',
  'sig=',
  'token is ',
  '"token": "',
  'pw',
  'hooks.slack.com/services/T',
];

describe('EventTypes', () => {
  test('the fifteen kinds of line, and isValid', () => {
    expect(EventTypes.values()).toEqual([
      'session-start',
      'session-stop',
      'msg-sent',
      'msg-received',
      'needs-owner',
      'subagent-start',
      'subagent-stop',
      'commit',
      'pr',
      'decision',
      'flow',
      'deploy',
      'tool-tick',
      'usage',
      'queue',
    ]);
    expect(EventTypes.isValid('commit')).toBe(true);
    expect(EventTypes.isValid('rollout')).toBe(false);
  });
});

describe('EventText', () => {
  test('a summary is one line, trimmed and cut', () => {
    expect(EventText.oneLine({ text: '  a\n\tb \r\n c  ', max: 50 })).toBe('a b c');
    expect(EventText.oneLine({ text: 'abcdefghij', max: 4 })).toBe('abcd');
    expect(EventText.oneLine({ text: 'x\u0000y\u001bz', max: 50 })).toBe('x y z');
  });

  test('a secret-shaped token is redacted before the text is cut', () => {
    const cases: [string, string][] = [
      [
        'pushed with ghp_abcdefghijklmnopqrstuvwxyz0123456789 today',
        'pushed with [redacted] today',
      ],
      ['publish npm_abcdefghijklmnopqrstu', 'publish [redacted]'],
      ['key sk-ant-abcdefghijklmnopqrstuvwx', 'key [redacted]'],
      ['aws AKIAABCDEFGHIJKLMNOP here', 'aws [redacted] here'],
      ['header Authorization: Bearer abc.def-ghi_jklmnop', 'header Authorization: [redacted]'],
      [
        'NPM_TOKEN=abc123 and PASSWORD: hunter2 done',
        'NPM_TOKEN=[redacted] and PASSWORD=[redacted] done',
      ],
      ['clone https://user:pa55word@github.com/x/y', 'clone https://[redacted]@github.com/x/y'],
      [`blob ${'a1B2'.repeat(12)} end`, 'blob [redacted] end'],
      [`sha256 ${'ab'.repeat(32)}`, 'sha256 [redacted]'],
    ];

    for (const [text, expected] of cases) {
      expect(EventText.oneLine({ text, max: 200 }), text).toBe(expected);
    }

    // The secret sits across the cut: it is gone before the cut, not half of it left.
    expect(EventText.oneLine({ text: 'x ghp_abcdefghijklmnopqrstuvwxyz0123456789', max: 12 })).toBe(
      'x [redacted]',
    );
  });

  test('prose that names the Bearer scheme is not a secret, a Bearer credential still is', () => {
    const prose = [
      'Bearer authentication',
      'uses bearer authentication scheme',
      'Bearer authentication. Next sentence',
      'the Bearer scheme sends credentials',
      'a Bearer-based flow',
    ];
    const credentials: [string, string][] = [
      ['Authorization: Bearer abcdef1234567890', 'Authorization: [redacted]'],
      ['header Bearer abc.def-ghi_jklmnop', 'header [redacted]'],
      ['bearer AbcdefGhijklmnopqrstUvwxyz', '[redacted]'],
      ['BEARER dXNlcjpwYXNzd29yZA==', '[redacted]'],
      [
        'Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p',
        'Bearer [redacted]',
      ],
    ];

    for (const text of prose) {
      expect(EventText.oneLine({ text, max: 200 }), text).toBe(text);
    }

    for (const [text, expected] of credentials) {
      expect(EventText.oneLine({ text, max: 200 }), text).toBe(expected);
    }
  });

  test('the shapes of a credential a person pastes: quoted names, Google, GitLab, Stripe, Basic, JWT, spoken', () => {
    const cases: [string, string][] = [
      ['config {"token": "abc123"} saved', 'config {token=[redacted]} saved'],
      ["{'api_key':'abc123'}", '{api_key=[redacted]}'],
      [`key AIza${'A1b2C3d4E5'.repeat(3)}12345 here`, 'key [redacted] here'],
      ['pat glpat-abcdefghijklmnopqrst1 x', 'pat [redacted] x'],
      ['live sk_live_abcdefgh12345678 x', 'live [redacted] x'],
      ['test sk_test_abcdefgh12345678 x', 'test [redacted] x'],
      ['restricted rk_live_abcdefgh12345678', 'restricted [redacted]'],
      ['Authorization: Basic dXNlcjpwYXNzd29yZA== sent', 'Authorization: [redacted] sent'],
      ['Basic dXNlcjpwYXNzMTIz sent', '[redacted] sent'],
      [
        'jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk ok',
        'jwt [redacted] ok',
      ],
      ['the password is hunter2 ok', 'the password is [redacted] ok'],
      ['Passwords were "p a s s" ok', 'Passwords is [redacted] ok'],
      ['API key is abc', 'API key is [redacted]'],
    ];

    for (const [text, expected] of cases) {
      expect(EventText.oneLine({ text, max: 300 }), text).toBe(expected);
    }
  });

  test('ordinary words that look near those shapes are left alone', () => {
    for (const text of [
      'Basic installation guide',
      'Basic usage of the tokenizer',
      'the token bucket is full',
      'keyboard shortcuts',
      'password reset page',
      'sk_live is the prefix',
      'eyJ is how a JWT starts',
    ]) {
      expect(EventText.oneLine({ text, max: 200 }), text).toBe(text);
    }
  });

  test('a control character of either range is a space, an escape sequence included', () => {
    expect(EventText.oneLine({ text: 'a\u001b[31mred\u009b2Jb', max: 50 })).toBe('a [31mred 2Jb');
    expect(EventText.stripControl({ text: 'x\u0007y\u007fz\u0085w' })).toBe('x y z w');
  });

  test('plain words, a commit hash, a branch and a path are left alone', () => {
    for (const text of [
      'merged feature/F-12-events-log into develop',
      'commit 6764140c8f1d2e3a4b5c6d7e8f9a0b1c2d3e4f50 landed',
      'turn ended',
      'reviewing packages/cli/src/events/log.ts',
    ]) {
      expect(EventText.oneLine({ text, max: 200 })).toBe(text);
    }
  });

  test('a credential on a command line, in a header or in a URL is redacted', () => {
    const awsKey = 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY';
    const cases: [string, string][] = [
      [
        'ran curl -u admin:S3cretPass https://x.example',
        'ran curl -u admin:[redacted] https://x.example',
      ],
      ['curl -s --user admin:S3cretPass x', 'curl -s --user admin:[redacted] x'],
      ['mysql -u root -pS3cret app', 'mysql -u root -p[redacted] app'],
      ['mariadb -h db -pS3cret', 'mariadb -h db -p[redacted]'],
      ['sshpass -p S3cret ssh host', 'sshpass -p [redacted] ssh host'],
      ['sshpass -v -pS3cret ssh host', 'sshpass -v -p[redacted] ssh host'],
      ['login --password S3cret now', 'login --password [redacted] now'],
      ['publish --token abc123 now', 'publish --token [redacted] now'],
      ['run --secret abc123 now', 'run --secret [redacted] now'],
      ['call --api-key abc123 now', 'call --api-key [redacted] now'],
      ['sign --key k3yV4lue9 now', 'sign --key [redacted] now'],
      ['login --password=S3cret now', 'login --password=[redacted] now'],
      [
        `header Authorization: token ${'0a1b2c3d'.repeat(5)} sent`,
        'header Authorization: [redacted] sent',
      ],
      ['Authorization: Token abc123def456', 'Authorization: [redacted]'],
      ['Proxy-Authorization: Negotiate YIIabc123', 'Proxy-Authorization: [redacted]'],
      ['Authorization: Digest response=6629fae4 ok', 'Authorization: [redacted] ok'],
      ['clone https://user:pa/ss@github.com/x/y', 'clone https://[redacted]@github.com/x/y'],
      ['clone https://user:p@ss@github.com/x/y', 'clone https://[redacted]@github.com/x/y'],
      ['clone https://user:p:ss@github.com/x/y', 'clone https://[redacted]@github.com/x/y'],
      [
        `post https://hooks.${'slack'}.com/services/${['T0123ABCD', 'B0123ABCD', 'abcdefghijklmnopqrstuvwx'].join('/')}`,
        'post https://hooks.slack.com/services/[redacted]',
      ],
      [
        `dsn https://${'0123456789abcdef'.repeat(2)}@o1.ingest.example.io/42`,
        'dsn https://[redacted]@o1.ingest.example.io/42',
      ],
      [`export AWS_SECRET_ACCESS_KEY=${awsKey}`, 'export AWS_SECRET_ACCESS_KEY=[redacted]'],
      [`aws_secret = ${awsKey}`, 'aws_secret=[redacted]'],
      [
        'blob https://a.blob.example.net/c/f?sv=2022-11-02&sig=AbCdEf0123456789%2Bxyz%3D ok',
        'blob https://a.blob.example.net/c/f?sv=2022-11-02&sig=[redacted] ok',
      ],
      ['db pw=hunter2 ok', 'db pw=[redacted] ok'],
      ['DB_PW: hunter2 ok', 'DB_PW=[redacted] ok'],
      ['pwd=hunter2 passwd=hunter2', 'pwd=[redacted] passwd=[redacted]'],
    ];

    for (const [text, expected] of cases) {
      expect(EventText.oneLine({ text, max: 300 }), text).toBe(expected);
    }
  });

  test('more programs, names, headers and prefixes that carry a credential are redacted', () => {
    const cases: [string, string][] = [
      ["mysql -u root -p'S3cret' app", 'mysql -u root -p[redacted] app'],
      ['redis-cli -h cache -a S3cretPass ping', 'redis-cli -h cache -a [redacted] ping'],
      ['get redis://:S3cretPass@cache:6379/0', 'get redis://[redacted]@cache:6379/0'],
      ['get rediss://:S3cretPass@cache.example:6380', 'get rediss://[redacted]@cache.example:6380'],
      [
        'docker login -u bot -p S3cretPass registry.example',
        'docker login -u bot -p [redacted] registry.example',
      ],
      ['docker login -p=S3cretPass', 'docker login -p=[redacted]'],
      ['az login -u bot -p S3cretPass', 'az login -u bot -p [redacted]'],
      ['sqlcmd -S db -U sa -P S3cretPass', 'sqlcmd -S db -U sa -P [redacted]'],
      [
        'aws configure set aws_secret_access_key S3cretValue',
        'aws configure set aws_secret_access_key [redacted]',
      ],
      ['wget --http-password S3cret x', 'wget --http-password [redacted] x'],
      ['wget --ftp-password S3cret x', 'wget --ftp-password [redacted] x'],
      ['sent Cookie: session=S3cretValue; theme=dark', 'sent Cookie: [redacted]'],
      ['got Set-Cookie: sid=S3cretValue; Path=/; HttpOnly', 'got Set-Cookie: [redacted]'],
      ['pass=S3cret ok', 'pass=[redacted] ok'],
      ['DB_PASS: S3cret ok', 'DB_PASS=[redacted] ok'],
      ['ansible_become_pass=S3cret ok', 'ansible_become_pass=[redacted] ok'],
      ['passphrase=S3cret ok', 'passphrase=[redacted] ok'],
      ['pw_x=S3cret ok', 'pw_x=[redacted] ok'],
      [`hub hf_${'aB3'.repeat(11)} ok`, 'hub [redacted] ok'],
      [`ocean dop_v1_${'0a1b2c3d'.repeat(8)} ok`, 'ocean [redacted] ok'],
      [`shop shpat_${'0a1b2c3d'.repeat(4)} ok`, 'shop [redacted] ok'],
      [`mail SG.${'aB3d'.repeat(6)}.${'xY9z'.repeat(11)} ok`, 'mail [redacted] ok'],
      [
        'clone https://ghp_abcdefghijklmnopqrstuvwxyz0123456789@github.com/x',
        'clone https://[redacted]@github.com/x',
      ],
    ];

    for (const [text, expected] of cases) {
      expect(EventText.oneLine({ text, max: 300 }), text).toBe(expected);
    }
  });

  test('a prompt flag, a variable, a path after --key, a switch value and a bare token in a URL are left alone', () => {
    for (const text of [
      'mysql -u root -p mydb',
      'mysql -uroot -p db < dump.sql',
      'mysqladmin -u root -p status',
      'sshpass -p "$PASS" ssh host',
      'mysql -p"$PW" app',
      'login --password "$PASSWORD"',
      'curl -u "$U:$P" https://x.example',
      'curl -u $USER:$PASS https://x.example',
      'publish --token ${TOKEN}',
      'docker login -p "$REGISTRY_PASSWORD" registry.example',
      'docker run -p 8080:80 image',
      'redis-cli -h cache ping',
      'sqlcmd -S db -E',
      'sign --key ~/.ssh/id_rsa',
      'sign --key keys/server.key',
      'sign --key src/main.ts',
      'sign --key ./K3ys/Abc',
      'gh_pw=1 show-pw=false pass=true',
      'bypass=always',
      'the Cookie header is set',
      'Cookie: none',
      'clone https://abc123@github.com/x',
    ]) {
      expect(EventText.oneLine({ text, max: 200 }), text).toBe(text);
    }
  });

  test('the words, flags and URLs near those shapes are left alone', () => {
    for (const text of [
      'the password field is required',
      'a token goes with each request',
      'reset the password and rotate the token',
      'mkdir -p dir/sub',
      'ls -p src',
      'cp -p a b',
      'ssh -p 22 host',
      'sshpass -f pwfile ssh -p 22 host',
      'git push -p origin',
      'git push -u origin main',
      'sort -u names.txt',
      'curl -u admin https://x.example',
      'docker login --password-stdin',
      'use --key-file key.pem',
      'init --key ACME',
      'pass --key to name the project',
      'set --token-path /run/t',
      'pass --secret-name app',
      'publish --token $NPM_TOKEN',
      'publish --token <value>',
      'Authorization: Bearer authentication',
      'the Authorization header is required',
      'ssh://git@github.com/x/y',
      'https://user@host.example/x',
      'http://localhost:4873/@venizia/vulcan',
      'https://host.example:8443/@scope/pkg',
      'upward=3 pwsh=x',
    ]) {
      expect(EventText.oneLine({ text, max: 200 }), text).toBe(text);
    }
  });

  test('a long text is cut before it is read whole, and a secret near the cut is still redacted', () => {
    const token = 'ghp_abcdefghijklmnopqrstuvwxyz0123456789';

    for (const piece of PIECES) {
      const text = `${piece.repeat(Math.ceil(1_000_000 / piece.length))} ${token}`;
      const start = performance.now();
      const cut = EventText.oneLine({ text, max: 200 });

      expect(performance.now() - start, JSON.stringify(piece)).toBeLessThan(1000);
      expect(Array.from(cut).length).toBeLessThanOrEqual(200);
    }

    expect(
      EventText.oneLine({ text: `${'w '.repeat(95)}${token} ${'z'.repeat(5000)}`, max: 200 }),
    ).toBe(`${'w '.repeat(95)}[redacted]`);
    expect(EventText.redactHead({ text: `x ${token} tail`, max: 12 })).toBe('x [redacted]');
  });

  test('a word cut by the read is not shown in part, when the read holds no space', () => {
    const long = `ghp_${'a1B2'.repeat(249)}`;
    const password = 'pAssw0rd'.repeat(5);
    const across = EventText.oneLine({
      text: `${long}https://user:${password}@host.example/x`,
      max: 200,
    });

    expect(across).toBe('[redacted]');
    expect(
      EventText.oneLine({
        text: `ghp_${'a1B2'.repeat(245)}https://user:pw@host.example/x`,
        max: 200,
      }),
    ).toBe('[redacted]://[redacted]@host.example/x');
  });
});

describe('EventSecrets: each pattern takes time in proportion to its input', () => {
  const patterns = [...EventSecrets.PATTERNS, EventSecrets.ASSIGNMENT, EventSecrets.SPOKEN];

  /** The fastest of a few runs: a pause of a busy machine in one run is not the pattern's time. */
  const timeOf = (opts: { pattern: RegExp; piece: string; size: number }): number => {
    const text = opts.piece.repeat(Math.ceil(opts.size / opts.piece.length)).slice(0, opts.size);

    return Math.min(
      ...Array.from({ length: 3 }, () => {
        const start = performance.now();

        text.replace(opts.pattern, EventConstants.REDACTED);

        return performance.now() - start;
      }),
    );
  };

  test('8 times the input takes about 8 times as long, never about 64 times', () => {
    for (const pattern of patterns) {
      for (const piece of PIECES) {
        const small = timeOf({ pattern, piece, size: 8 * 1024 });
        const large = timeOf({ pattern, piece, size: 64 * 1024 });

        expect(large, `${pattern.source} on ${JSON.stringify(piece)}`).toBeLessThan(
          Math.max(40, 24 * small),
        );
      }
    }
  });
});

describe('EventFlow', () => {
  test('Flow: F-n in the first line of a message', () => {
    expect(EventFlow.fromText({ text: 'Flow: F-12 board sync\nthe body F-99' })).toBe('F-12');
    expect(EventFlow.fromText({ text: '\n\nfyi. Flow:   F-3' })).toBe('F-3');
    expect(EventFlow.fromText({ text: 'no flow here\nFlow: F-5' })).toBeUndefined();
    expect(EventFlow.fromText({ text: 'Flow: F-x' })).toBeUndefined();
    expect(EventFlow.fromText({ text: 'Workflow: F-7' })).toBeUndefined();
  });

  test('F-n as a whole segment of a branch name', () => {
    expect(EventFlow.fromBranchName({ branch: 'feature/F-12-events-log' })).toBe('F-12');
    expect(EventFlow.fromBranchName({ branch: 'F-4-x' })).toBe('F-4');
    expect(EventFlow.fromBranchName({ branch: 'fix/F-4' })).toBe('F-4');
    expect(EventFlow.fromBranchName({ branch: 'feature/WF-12-x' })).toBeUndefined();
    expect(EventFlow.fromBranchName({ branch: 'feature/F-12x' })).toBeUndefined();
    expect(EventFlow.fromBranchName({ branch: 'develop' })).toBeUndefined();
  });

  test('--flow must look like F-n', () => {
    expect(EventFlow.isValid({ flow: 'F-1' })).toBe(true);
    expect(EventFlow.isValid({ flow: 'f-1' })).toBe(false);
    expect(EventFlow.isValid({ flow: 'F-1 x' })).toBe(false);
  });

  test('the branch is read from HEAD without git, in a folder, a subfolder and a linked worktree', () => {
    const root = createProject({ files: { 'a/b/c.txt': 'x' } });

    git({ cwd: root, args: ['init', '--quiet', '-b', 'feature/F-21-thing'] });
    git({ cwd: root, args: ['config', 'user.name', 'T'] });
    git({ cwd: root, args: ['config', 'user.email', 't@example.dev'] });
    git({ cwd: root, args: ['add', '-A'] });
    git({ cwd: root, args: ['commit', '--quiet', '-m', 'x'] });

    expect(EventFlow.fromBranch({ cwd: root })).toBe('F-21');
    expect(EventFlow.fromBranch({ cwd: join(root, 'a/b') })).toBe('F-21');

    const worktree = join(root, 'wt');

    git({ cwd: root, args: ['worktree', 'add', '-q', '-b', 'fix/F-22-other', worktree] });

    expect(EventFlow.fromBranch({ cwd: worktree })).toBe('F-22');

    git({ cwd: worktree, args: ['checkout', '-q', '--detach'] });

    expect(EventFlow.fromBranch({ cwd: worktree })).toBeUndefined();
  });

  test('outside a repository there is no flow, and no crash', () => {
    expect(EventFlow.fromBranch({ cwd: createProject({ files: {} }) })).toBeUndefined();
  });
});

describe('EventLog', () => {
  test('a built event has the documented fields in order, a clean summary and no empty field', () => {
    const event = EventLog.build({
      type: 'commit',
      summary: ' fixed  the\nlock ',
      actor: 'pnt-vulcan-1',
      source: 'cli',
      flowId: 'F-2',
      ref: 'abc1234',
      now: NOW,
    });

    expect(Object.keys(event)).toEqual([
      'id',
      'ts',
      'flowId',
      'actor',
      'type',
      'summary',
      'ref',
      'source',
    ]);
    expect(event.ts).toBe('2026-11-03T09:30:00.000Z');
    expect(event.summary).toBe('fixed the lock');

    const bare = EventLog.build({
      type: 'pr',
      summary: 's',
      actor: 'a',
      source: 'cli',
      ref: '  ',
      now: NOW,
    });

    expect(Object.keys(bare)).toEqual(['id', 'ts', 'actor', 'type', 'summary', 'source']);
  });

  test('a flow line keeps context (600 characters) and next (200) as one clean line each, after why and before source', () => {
    const event = EventLog.build({
      type: 'flow',
      summary: 'Title',
      actor: 'a',
      source: 'cli',
      flowId: 'F-1',
      why: 'because',
      context: `${'x'.repeat(700)}`,
      next: `a\nb ${'n'.repeat(300)}`,
      now: NOW,
    });

    expect(Object.keys(event)).toEqual([
      'id',
      'ts',
      'flowId',
      'actor',
      'type',
      'summary',
      'why',
      'context',
      'next',
      'source',
    ]);
    expect(event.context).toHaveLength(600);
    expect(Array.from(event.next ?? '')).toHaveLength(200);
    expect(event.next).not.toContain('\n');
    expect(EventLog.parse({ line: JSON.stringify(event) })).toEqual(event);
    expect(
      EventLog.build({
        type: 'flow',
        summary: 'T',
        actor: 'a',
        source: 'cli',
        context: '  ',
        now: NOW,
      }),
    ).not.toHaveProperty('context');
    expect(EventLog.parse({ line: JSON.stringify({ ...event, context: 7 }) })).toBeUndefined();
  });

  test('parse cleans the free text of a line as build does: one line, secrets redacted, the same caps', () => {
    const token = 'ghp_abcdefghijklmnop1234567890';
    const line = JSON.stringify({
      id: 'i1',
      ts: '2026-11-03T09:30:00.000Z',
      actor: 'a',
      type: 'flow',
      summary: `${token} ${'s '.repeat(1_000_000)}`,
      why: `line one\n${token} ${'w'.repeat(5000)}`,
      context: `${token} ${'c '.repeat(2000)}`,
      next: `${'n '.repeat(2000)} ${token}`,
      source: 'cli',
    });
    const event = EventLog.parse({ line });

    expect(event).toBeDefined();
    expect(JSON.stringify(event)).not.toContain(token);
    expect(Array.from(event?.summary ?? '').length).toBeLessThanOrEqual(200);
    expect(Array.from(event?.why ?? '').length).toBeLessThanOrEqual(200);
    expect(Array.from(event?.context ?? '').length).toBeLessThanOrEqual(600);
    expect(Array.from(event?.next ?? '').length).toBeLessThanOrEqual(200);
    expect(event?.why).not.toContain('\n');
    expect(event?.summary).toStartWith('[redacted]');
    expect(event?.context).toStartWith('[redacted]');
  });

  test('parse reads a long stored line in bounded time and cuts it', () => {
    for (const piece of PIECES) {
      const line = JSON.stringify({
        id: 'i1',
        ts: '2026-11-03T09:30:00.000Z',
        actor: 'a',
        type: 'flow',
        summary: piece.repeat(Math.ceil(100_000 / piece.length)),
        context: piece.repeat(Math.ceil(100_000 / piece.length)),
        source: 'cli',
      });
      const start = performance.now();
      const event = EventLog.parse({ line });

      expect(performance.now() - start, JSON.stringify(piece)).toBeLessThan(1000);
      expect(Array.from(event?.summary ?? '').length).toBeLessThanOrEqual(200);
      expect(Array.from(event?.context ?? '').length).toBeLessThanOrEqual(600);
    }
  });

  test('parse and build clean a ref too: a token is redacted and a long value is cut', () => {
    const token = 'ghp_abcdefghijklmnop1234567890';
    const long = `from:${token} ${'r'.repeat(5000)}`;
    const built = EventLog.build({
      type: 'msg-received',
      summary: 's',
      actor: 'a',
      source: 'cli',
      ref: long,
      now: NOW,
    });
    const read = EventLog.parse({
      line: JSON.stringify({
        id: 'i1',
        ts: '2026-11-03T09:30:00.000Z',
        actor: 'a',
        type: 'msg-received',
        summary: 's',
        ref: long,
        source: 'cli',
      }),
    });

    for (const ref of [built.ref ?? '', read?.ref ?? '']) {
      expect(ref).not.toContain(token);
      expect(ref).toStartWith('from:[redacted]');
      expect(Array.from(ref).length).toBeLessThanOrEqual(120);
    }
  });

  test('parse strips control characters from every text field, so tail never prints an escape sequence', () => {
    const line = JSON.stringify({
      id: 'i\u001bd',
      ts: '2026-11-03T09:30:00.000Z',
      flowId: 'F-1\u001b',
      actor: 'a\u001b[2Jb',
      type: 'commit',
      summary: 'x\u009by',
      ref: 'r\u0007',
      source: 'cli\u001b',
    });
    const event = EventLog.parse({ line });

    expect(JSON.stringify(event)).not.toMatch(/\\u00(1b|9b|07)/);
    expect(event).toMatchObject({ actor: 'a [2Jb', summary: 'x y', ref: 'r', source: 'cli ' });
  });

  test('ids are UUIDv7, carry the time they were made for, sort by it and do not collide', () => {
    const first = EventLog.newId({ now: NOW });
    const later = EventLog.newId({ now: NOW + 1 });
    const ids = new Set(Array.from({ length: 200 }, () => EventLog.newId({ now: NOW })));

    expect(first < later).toBe(true);
    expect(ids.size).toBe(200);
    expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(Number.parseInt(first.replaceAll('-', '').slice(0, 12), 16)).toBe(NOW);
  });

  test('append commits one row with the project of the manifest, creating the database', () => {
    const root = keyed();
    const event = EventLog.build({
      type: 'pr',
      summary: 'opened',
      actor: 'a',
      source: 'cli',
      now: NOW,
    });

    expect(EventStore.exists({ root })).toBe(false);

    const [written] = VulzLogger.commit({ source: 'cli', root, events: [event] });

    expect(written).toEqual({ ...event, project: 'ACME' });
    expect(EventStore.exists({ root })).toBe(true);

    using db = new Database(EventStore.fileOf({ root }), { readonly: true });

    const rows = db.query<{ line: string }, []>('SELECT line FROM event').all();

    expect(rows).toHaveLength(1);
    expect(JSON.parse(rows[0]?.line ?? '')).toEqual({ ...event, project: 'ACME' });
    expect(EventStore.readAll({ root }).events).toEqual([{ ...event, project: 'ACME' }]);
    expect(
      readdirSync(join(root, '.agents/local')).filter((name) => name.endsWith('.jsonl')),
    ).toEqual([]);
  });

  test('append throws, writing nothing, when the project has no key', () => {
    const root = createProject({ files: {} });
    const event = EventLog.build({ type: 'pr', summary: 'x', actor: 'a', source: 'cli', now: NOW });

    expect(() => VulzLogger.commit({ source: 'cli', root, events: [event] })).toThrow();
    expect(EventStore.exists({ root })).toBe(false);
  });

  test('read returns the events oldest first, filtered by since, and counts what is not an event', () => {
    const root = keyed();
    const at = (offset: number, type: 'commit' | 'pr') =>
      EventLog.build({
        type,
        summary: `at ${offset}`,
        actor: 'a',
        source: 'cli',
        now: NOW + offset,
      });

    for (const event of [at(2000, 'pr'), at(0, 'commit'), at(1000, 'commit')]) {
      VulzLogger.commit({ source: 'cli', root, events: [event] });
    }

    // An event two days back, then rows the database accepts (an id, a time, a type, an actor, a project) that are not an event:
    // one without a summary, one of an unknown type, one with a status that does not exist.
    const old = EventLog.build({
      type: 'commit',
      summary: 'old',
      actor: 'a',
      source: 'cli',
      now: NOW - 2 * 86_400_000,
    });

    VulzLogger.commit({ source: 'cli', root, events: [old] });

    const db = new Database(EventStore.fileOf({ root }));
    const bad = [
      { id: 'bad-shape-1', ts: at(0, 'pr').ts, type: 'commit', actor: 'a', project: 'ACME' },
      { ...at(0, 'pr'), type: 'rollout', project: 'ACME' },
      { ...at(0, 'pr'), status: 'bogus', project: 'ACME' },
    ];

    for (const line of bad) {
      db.run('INSERT INTO event (line) VALUES (?)', [JSON.stringify(line)]);
    }

    db.close();

    const all = EventStore.readAll({ root });

    expect(all.events.map((event) => event.summary)).toEqual(['old', 'at 0', 'at 1000', 'at 2000']);
    expect(all.skipped).toBe(3);

    const since = EventStore.readAll({ root, since: NOW + 500 });

    expect(since.events.map((event) => event.summary)).toEqual(['at 1000', 'at 2000']);
  });

  test('a project with no database holds no events, and reading makes none', () => {
    const root = keyed();

    expect(EventStore.readAll({ root })).toEqual({ events: [], skipped: 0 });
    expect(EventStore.exists({ root })).toBe(false);
  });

  test('sessions appending at the same moment do not interleave or lose a line', () => {
    const root = keyed();
    const script = join(import.meta.dir, 'append-many.helper.ts');
    const children = Array.from({ length: 6 }, (_, index) =>
      Bun.spawn([process.execPath, script, root, String(index), '150'], {
        stdout: 'pipe',
        stderr: 'pipe',
      }),
    );

    return Promise.all(children.map((child) => child.exited)).then(() => {
      const { events, skipped } = EventStore.readAll({ root });

      expect(skipped).toBe(0);
      expect(events.length).toBe(6 * 150);
      expect(new Set(events.map((event) => event.id)).size).toBe(6 * 150);
    });
  });
});

describe('EventSettings', () => {
  const projectWith = (opts: { events?: unknown; raw?: string }): string =>
    createProject({
      files: {
        '.agents/local/vulcan.manifest.json':
          opts.raw ?? JSON.stringify(opts.events === undefined ? {} : { events: opts.events }),
      },
    });

  test('off and in the project when the manifest is silent, missing or broken', () => {
    expect(EventSettings.read({ root: createProject({ files: {} }) })).toEqual({ log: false });
    expect(EventSettings.read({ root: projectWith({}) })).toEqual({ log: false });
    expect(EventSettings.read({ root: projectWith({ raw: '{ nope' }) })).toEqual({ log: false });
    expect(EventSettings.read({ root: projectWith({ events: 'yes' }) })).toEqual({ log: false });
    expect(EventSettings.read({ root: projectWith({ events: { log: 'true' } }) })).toEqual({
      log: false,
    });
  });

  test('log and dir are read; a dir that is not absolute is ignored', () => {
    expect(EventSettings.read({ root: projectWith({ events: { log: true } }) })).toEqual({
      log: true,
    });
    expect(
      EventSettings.read({ root: projectWith({ events: { log: false, dir: '/shared/events' } }) }),
    ).toEqual({
      log: false,
      dir: '/shared/events',
    });
    expect(
      EventSettings.read({ root: projectWith({ events: { log: true, dir: 'rel/events' } }) }),
    ).toEqual({
      log: true,
    });
  });

  test('dirOf: the asked folder, else the manifest dir, else the project default', () => {
    const root = projectWith({ events: { log: true, dir: '/shared/events' } });

    expect(EventSettings.dirOf({ root, dir: '/other' })).toBe('/other');
    expect(EventSettings.dirOf({ root })).toBe('/shared/events');
    const plain = projectWith({ events: { log: true } });

    expect(EventSettings.dirOf({ root: plain })).toBe(join(plain, '.agents/local/events'));
    expect(EventSettings.dirOf({ root: '/p', dir: 'rel' })).toBe('/p/rel');
  });

  test('rootOf: the nearest folder above with the manifest or .git, itself included', () => {
    const withManifest = createProject({
      files: { '.agents/local/vulcan.manifest.json': '{}', 'a/b/c/x.txt': 'x' },
    });
    const gitOnly = createProject({
      files: { '.git/HEAD': 'ref: refs/heads/x\n', 'a/b/x.txt': 'x' },
    });
    const nested = createProject({
      files: {
        '.agents/local/vulcan.manifest.json': '{}',
        'inner/.git/HEAD': 'x',
        'inner/deep/x.txt': 'x',
      },
    });
    const both = createProject({
      files: { '.agents/local/vulcan.manifest.json': '{}', '.git/HEAD': 'x', 'w/x.txt': 'x' },
    });

    expect(EventSettings.rootOf({ cwd: join(withManifest, 'a/b/c') })).toBe(withManifest);
    expect(EventSettings.rootOf({ cwd: withManifest })).toBe(withManifest);
    expect(EventSettings.rootOf({ cwd: join(gitOnly, 'a/b') })).toBe(gitOnly);
    expect(EventSettings.rootOf({ cwd: join(both, 'w') })).toBe(both);
    // A repository inside a project is a project of its own.
    expect(EventSettings.rootOf({ cwd: join(nested, 'inner/deep') })).toBe(join(nested, 'inner'));
  });

  test('dirError names why a folder is refused', () => {
    expect(EventSettings.dirError({ dir: '/abs/ok' })).toBeUndefined();
    expect(EventSettings.dirError({ dir: '~/events' })).toContain('absolute');
    expect(EventSettings.dirError({ dir: 'events' })).toContain('absolute');
    expect(EventSettings.dirError({ dir: '/a\0b' })).toContain('NUL');
  });
});

describe('EventActor', () => {
  const sessions = (opts: { files: Record<string, string> }): string => {
    const config = createProject({ files: {} });

    mkdirSync(join(config, 'sessions'));

    for (const [name, text] of Object.entries(opts.files)) {
      writeFileSync(join(config, 'sessions', name), text);
    }

    return config;
  };

  test('VULCAN_ACTOR wins', () => {
    expect(EventActor.resolve({ sessionId: 'abc', env: { VULCAN_ACTOR: 'pnt-x-1' } })).toBe(
      'pnt-x-1',
    );
  });

  test('the name Claude Code gave the session, found by session id, past a broken file', () => {
    const config = sessions({
      files: {
        '1.json': '{ not json',
        '2.json': JSON.stringify({ sessionId: 'other', name: 'someone-else' }),
        '3.json': JSON.stringify({
          sessionId: 'abcdef12-0000',
          name: 'pnt-vulcan-1',
          status: 'idle',
        }),
      },
    });

    expect(
      EventActor.resolve({ sessionId: 'abcdef12-0000', env: { CLAUDE_CONFIG_DIR: config } }),
    ).toBe('pnt-vulcan-1');
  });

  test('several files for one session: a live process wins, then the newest', () => {
    const DEAD = 2_147_483_000;
    const file = (opts: { name: string; pid: number; updatedAt: number }) =>
      JSON.stringify({ sessionId: 's1', ...opts });
    const resolve = (files: Record<string, string>) =>
      EventActor.resolve({ sessionId: 's1', env: { CLAUDE_CONFIG_DIR: sessions({ files }) } });

    expect(
      resolve({
        '1.json': file({ name: 'old-live', pid: process.pid, updatedAt: 1 }),
        '2.json': file({ name: 'new-dead', pid: DEAD, updatedAt: 99 }),
      }),
    ).toBe('old-live');
    expect(
      resolve({
        '1.json': file({ name: 'older', pid: DEAD, updatedAt: 5 }),
        '2.json': file({ name: 'newer', pid: DEAD + 1, updatedAt: 9 }),
        '3.json': file({ name: 'oldest', pid: DEAD + 2, updatedAt: 1 }),
      }),
    ).toBe('newer');
    expect(
      resolve({
        '1.json': file({ name: 'a-live', pid: process.pid, updatedAt: 5 }),
        '2.json': file({ name: 'b-live', pid: process.pid, updatedAt: 9 }),
      }),
    ).toBe('b-live');
  });

  test('without a name: claude: and the start of the session id; without a session: unknown', () => {
    const config = sessions({ files: {} });

    expect(
      EventActor.resolve({ sessionId: 'abcdef12-0000', env: { CLAUDE_CONFIG_DIR: config } }),
    ).toBe('claude:abcdef12');
    expect(EventActor.resolve({ env: { CLAUDE_CONFIG_DIR: config } })).toBe('unknown');
    expect(
      EventActor.resolve({ sessionId: 'x', env: { CLAUDE_CONFIG_DIR: join(config, 'missing') } }),
    ).toBe('claude:x');
  });

  test('a name is the actor only when the session was named: derived, auto and collision names are not', () => {
    const resolve = (nameSource: string | undefined): string =>
      EventActor.resolve({
        sessionId: 'abcdef12-0000',
        env: {
          CLAUDE_CONFIG_DIR: sessions({
            files: {
              '1.json': JSON.stringify({
                sessionId: 'abcdef12-0000',
                name: 'my-folder-6d',
                ...(nameSource === undefined ? {} : { nameSource }),
              }),
            },
          }),
        },
      });

    for (const given of ['user', 'peer']) {
      expect(resolve(given)).toBe('my-folder-6d');
    }

    for (const made of ['derived', 'auto', 'collision']) {
      expect(resolve(made)).toBe('claude:abcdef12');
    }

    // No readable source: a person's name more often than not, and hiding a real agent is the worse mistake.
    expect(resolve(undefined)).toBe('my-folder-6d');
    expect(resolve('something-new')).toBe('my-folder-6d');
  });

  test('two registry files for one session, a derived name and a given one: the given name wins, even when the derived file is newer or lives', () => {
    const file = (opts: { name: string; nameSource: string; pid: number; updatedAt: number }) =>
      JSON.stringify({ sessionId: 's1', ...opts });
    const resolve = (files: Record<string, string>) =>
      EventActor.resolve({ sessionId: 's1', env: { CLAUDE_CONFIG_DIR: sessions({ files }) } });

    expect(
      resolve({
        '1.json': file({
          name: 'folder-6d',
          nameSource: 'derived',
          pid: process.pid,
          updatedAt: 99,
        }),
        '2.json': file({ name: 'pnt-x-1', nameSource: 'user', pid: 2_147_483_000, updatedAt: 1 }),
      }),
    ).toBe('pnt-x-1');
    expect(
      resolve({
        '1.json': file({
          name: 'folder-6d',
          nameSource: 'derived',
          pid: process.pid,
          updatedAt: 99,
        }),
      }),
    ).toBe('claude:s1');
  });

  test('isNamed: an actor of the fallback shapes (claude:<id>, unknown) is not a name', () => {
    expect(EventActorNames.isNamed({ actor: 'pnt-vulcan-1' })).toBe(true);
    expect(EventActorNames.isNamed({ actor: 'claude:abcdef12' })).toBe(false);
    expect(EventActorNames.isNamed({ actor: 'unknown' })).toBe(false);
    expect(EventActorNames.isNamed({ actor: 'claudette' })).toBe(true);
  });

  test('a name is one clean line', () => {
    const config = sessions({
      files: {
        '1.json': JSON.stringify({
          sessionId: 's',
          name: 'a\nb   ghp_abcdefghijklmnopqrstuvwxyz0123456789',
        }),
      },
    });

    expect(EventActor.resolve({ sessionId: 's', env: { CLAUDE_CONFIG_DIR: config } })).toBe(
      'a b [redacted]',
    );
  });
});

test('git is available to the tests that need it', () => {
  expect(SpawnUtility.spawnSyncBounded({ cmd: ['git', '--version'], cwd: '.' }).exitCode).toBe(0);
});
