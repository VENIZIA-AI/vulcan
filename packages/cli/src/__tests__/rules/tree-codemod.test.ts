import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { GitFiles } from '../../common/git-files.ts';
import { ManifestConstants } from '../../manifest/index.ts';
import { ProjectRules, RuleFiles, RuleParser, RulesTreeCodemod } from '../../rules/index.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';

afterAll(removeProjects);

const RULES = `# Agent rules

<!-- okf:generated:contents start -->
- [W - Write](#w---write)
<!-- okf:generated:contents end -->

## W - Write

| ID | Rule |
|---|---|
| **W-00** | **Never sign a commit.** No trailer; a pipe \\| in text stays. |
| **W-01** | **Git writes happen on the user's word.** Approval for one task never carries over. |

## C - Code

| ID | Rule | Enforced by |
|---|---|---|
| C-01 | Extends V-C05-001. A bare ID of the project. | lint |
`;

const AGENTS = `# x

| Read | What |
|---|---|
| [\`.agents/rules.md\`](.agents/rules.md) | this project's own rules |
`;

const CONFIG = "export default { agent: { rules: { 'V-W02-001': 'read-only' } } };\n";

const files = (opts: { rules?: string } = {}): Record<string, string> => {
  return {
    '.configs/vulcan.config.mts': CONFIG,
    'AGENTS.md': AGENTS,
    '.agents/rules.md': opts.rules ?? RULES,
  };
};

const runCodemod = (opts: { root: string; isReverse?: boolean }) => {
  return runCli({
    args: [
      'config',
      'codemod',
      'rules-tree',
      '.',
      '--write',
      ...(opts.isReverse ? ['--reverse'] : []),
    ],
    cwd: opts.root,
  });
};

const run = (opts: {
  read: Record<string, string>;
  isReverse?: boolean;
  tree?: string[];
  readme?: string;
}) => {
  return RulesTreeCodemod.run({
    root: '/x',
    readme: opts.readme,
    read: (path) => {
      return opts.read[path];
    },
    list: () => {
      return opts.tree ?? [];
    },
    isReverse: opts.isReverse,
  });
};

describe('the rules-tree codemod, forward', () => {
  test('a row in the form C10-001 becomes a rule file, never prose', () => {
    const result = run({
      read: files({ rules: '| ID | Rule |\n|---|---|\n| C10-001 | One colour. |\n' }),
    });
    const paths = result.ok
      ? result.changes.map((change) => {
          return change.path;
        })
      : [];

    expect(paths).toContain('.agents/rules/code/general/C10-001.md');
  });

  test('every rule becomes one file in the group of its letter, with its text kept as written', () => {
    const result = run({ read: files() });

    expect(result.ok).toBe(true);

    const changes = result.ok ? result.changes : [];
    const paths = changes.map((change) => {
      return change.path;
    });

    expect(paths).toEqual([
      '.agents/rules/write/general/W-00.md',
      '.agents/rules/write/general/W-01.md',
      '.agents/rules/code/general/C-01.md',
      '.agents/rules.md',
      'AGENTS.md',
    ]);

    const first = changes[0]?.text ?? '';

    expect(first).toContain('id: W-00');
    expect(first).toContain('title: "Never sign a commit"');
    expect(first).toContain('description: "Never sign a commit"');
    expect(first).toContain('group: write');
    expect(first).toContain('No trailer; a pipe | in text stays.');
    expect(changes[2]?.text).toContain('enforcement: "lint"');
    expect(
      changes.find((change) => {
        return change.path === '.agents/rules.md';
      })?.text,
    ).toBeUndefined();
    expect(
      changes.find((change) => {
        return change.path === 'AGENTS.md';
      })?.text,
    ).toContain('[`.agents/rules/`](.agents/rules/)');
  });

  test('a long first sentence is cut at a word, 60 characters for the title and 160 for the description', () => {
    const sentence = Array.from({ length: 60 }, (_, index) => {
      return `word${index}`;
    }).join(' ');
    const result = run({ read: files({ rules: `| **W-00** | ${sentence}. Then more. |\n` }) });
    const text = result.ok ? (result.changes[0]?.text ?? '') : '';
    const title = /^title: "(.*)"$/m.exec(text)?.[1] ?? '';
    const description = /^description: "(.*)"$/m.exec(text)?.[1] ?? '';

    expect(title.length).toBeLessThanOrEqual(60);
    expect(description.length).toBeLessThanOrEqual(160);
    expect(description.length).toBeGreaterThan(60);
    expect(title.endsWith(' ')).toBe(false);
  });

  test('no rules file means nothing to do', () => {
    expect(run({ read: {} })).toEqual({
      ok: true,
      changes: [],
      notes: ['no .agents/rules.md: nothing to do'],
    });
  });

  test('prose outside the tables moves, as written, into the README of the tree', () => {
    const result = run({
      read: files({ rules: `# Rules\n\nA paragraph the file would lose.\n\n${RULES}` }),
      readme: '# Rules - x\n',
    });
    const changes = result.ok ? result.changes : [];
    const readme =
      changes.find((change) => {
        return change.path === '.agents/rules/README.md';
      })?.text ?? '';

    expect(result.ok).toBe(true);
    expect(readme).toContain('# Rules - x');
    expect(readme).toContain('A paragraph the file would lose.');
  });

  test('the template intro and the group index table are dropped, as they are generated', () => {
    const rules = `# Agent rules

The base rules ship with VULCAN (\`node_modules/@venizia/vulcan/base/rules.md\`). Add this project's
own rules below with bare IDs (\`W-01\`, \`C-19\`, ...). Base IDs carry the \`V-\` namespace (\`V-W-01\`),
so the two never collide; never give a project rule a \`V-\` ID.

| Group | Rules |
|---|---|
| W | W-01 |

| ID | Rule |
|---|---|
| W-01 | One rule. |
`;
    const result = run({ read: files({ rules }), readme: '# Rules - x\n' });
    const changes = result.ok ? result.changes : [];

    expect(
      changes.find((change) => {
        return change.path === '.agents/rules/README.md';
      })?.text,
    ).toBe('# Rules - x\n');
  });

  test('a table whose first header cell is not ID is prose: it moves to the README and its IDs are no rules', () => {
    const rules = `${RULES}\n## What is enforced\n\n| Rule | Enforced by |\n|---|---|\n| C-01 | lint |\n| V-W02-001 | a hook |\n`;
    const result = run({ read: files({ rules }), readme: '# Rules - x\n' });
    const changes = result.ok ? result.changes : [];
    const readme =
      changes.find((change) => {
        return change.path === '.agents/rules/README.md';
      })?.text ?? '';

    expect(result.ok).toBe(true);
    expect(
      changes.filter((change) => {
        return change.path.endsWith('/C-01.md');
      }),
    ).toHaveLength(1);
    expect(readme).toContain('| V-W02-001 | a hook |');
  });

  test('a file with no rule row is deleted and the README is the template', () => {
    const result = run({
      read: files({
        rules: '# Rules\n\n| ID | Rule | Enforced by |\n|----|------|-------------|\n',
      }),
      readme: '# Rules - x\n',
    });
    const changes = result.ok ? result.changes : [];

    expect(result.ok).toBe(true);
    expect(
      changes.find((change) => {
        return change.path === '.agents/rules/README.md';
      })?.text,
    ).toBe('# Rules - x\n');
    expect(
      changes.find((change) => {
        return change.path === '.agents/rules.md';
      })?.text,
    ).toBeUndefined();
  });

  test('the stale base/rules.md row of AGENTS.md points at the folder', () => {
    const agents = '| `node_modules/@venizia/vulcan/base/rules.md` | the base rules |\n';
    const result = run({ read: { ...files(), 'AGENTS.md': agents } });
    const changes = result.ok ? result.changes : [];

    expect(
      changes.find((change) => {
        return change.path === 'AGENTS.md';
      })?.text,
    ).toContain('base/rules/');
  });

  test('a letter without a group says to map it or delete it', () => {
    const result = run({ read: files({ rules: '| **D-05** | x |\n' }) });

    expect(result.ok ? '' : result.reason).toContain('map it to');
    expect(result.ok ? '' : result.reason).toContain('delete it');
  });

  test('a first sentence is not cut at an abbreviation and skips a leading Extends', () => {
    const result = run({
      read: files({ rules: '| C-09 | Extends V-C05-001. Use e.g. a name that says it. More. |\n' }),
    });
    const text = result.ok ? (result.changes[0]?.text ?? '') : '';

    expect(text).toContain('title: "Use e.g. a name that says it"');
  });

  test('a base ID, a letter without a group, a duplicate and a taken path are each refused', () => {
    const reason = (rules: string, tree: Record<string, string> = {}): string => {
      const result = run({ read: { ...files({ rules }), ...tree } });

      return result.ok ? '' : result.reason;
    };

    expect(reason('| **V-W-01** | base rule |\n')).toContain('a base rule has no place here');
    expect(reason('| **V-W01-001** | base rule |\n')).toContain('a base rule has no place here');
    expect(reason('| **Z-01** | x |\n')).toContain('Z-01 has no group');
    expect(reason('| W-01 | a |\n| W-01 | b |\n')).toContain('W-01 is in the file twice');
    expect(reason('| W-01 | a |\n', { '.agents/rules/write/general/W-01.md': 'x' })).toContain(
      'is there already',
    );
  });
});

const readmeOf = (opts: { rules: string }): string => {
  const result = run({ read: files({ rules: opts.rules }), readme: '# Rules - x\n' });
  const changes = result.ok ? result.changes : [];

  return (
    changes.find((change) => {
      return change.path === '.agents/rules/README.md';
    })?.text ?? ''
  );
};

describe('the rules-tree codemod keeps the headings of the prose', () => {
  test('the heading of a table that is not a rules table stays, one level deeper', () => {
    const readme = readmeOf({
      rules: `${RULES}\n## Old IDs\n\n| Old | Now |\n|---|---|\n| H-01 | W-01 |\n`,
    });

    expect(readme).toContain('### Old IDs');
    expect(readme).toContain('| H-01 | W-01 |');
  });

  test('a heading followed by plain prose stays, one level deeper', () => {
    const readme = readmeOf({ rules: `${RULES}\n## Notes\n\nRead the guide first.\n` });

    expect(readme).toContain('### Notes\n\nRead the guide first.');
  });

  test('the title and the headings of the rules and the group tables go', () => {
    const readme = readmeOf({
      rules: `# Agent rules\n\n## Groups\n\n| Group | Rules |\n|---|---|\n| W | W-01 |\n\n${RULES}\nProse.\n`,
    });

    expect(readme).toContain('Prose.');
    expect(readme).not.toContain('Agent rules');
    expect(readme).not.toContain('## Groups');
    expect(readme).not.toContain('W - Write');
    expect(readme).not.toContain('C - Code');
  });

  test('a blank line between a table and the prose after it stays, or the prose becomes a row', () => {
    const readme = readmeOf({
      rules: `${RULES}\n## Old IDs\n\n| Old | Now |\n|---|---|\n| H-01 | W-01 |\n\nAfter the table.\n`,
    });

    expect(readme).toContain('| H-01 | W-01 |\n\nAfter the table.');
  });
});

describe('the rules-tree codemod lists the relative links that now sit deeper', () => {
  const notesOf = (opts: { rules: string }): string[] => {
    const result = run({ read: files({ rules: opts.rules }), readme: '# Rules - x\n' });

    return result.ok ? result.notes : [];
  };

  test('a link of the prose and of a rule is listed with the file it is in and the target as written', () => {
    const notes = notesOf({
      rules: [
        RULES,
        'See [the index](knowledge/index.md#top) and [the guide](../docs/guide.md "g").',
        '[x]: knowledge/ref.md',
        '| **W-02** | See [doc](knowledge/x.md). | [guard](knowledge/g.md) |',
        '',
      ].join('\n'),
    });

    expect(notes).toContain(
      '5 relative link(s) now sit deeper, check by hand (.agents/rules/README.md is one folder deeper than .agents/rules.md, a rule file three):',
    );
    expect(notes).toContain('  .agents/rules/README.md: knowledge/index.md#top');
    expect(notes).toContain('  .agents/rules/README.md: ../docs/guide.md');
    expect(notes).toContain('  .agents/rules/README.md: knowledge/ref.md');
    expect(notes).toContain('  .agents/rules/write/general/W-02.md: knowledge/x.md');
    expect(notes).toContain('  .agents/rules/write/general/W-02.md: knowledge/g.md');
  });

  test('a URL, an absolute path, an anchor, a code span and a fenced block are not listed', () => {
    const notes = notesOf({
      rules: [
        RULES,
        '[u](https://example.com/a.md) [m](mailto:a@b.c) [r](/docs/a.md) [h](#top) `[c](knowledge/c.md)`',
        '```md',
        '[f](knowledge/f.md)',
        '```',
        '',
      ].join('\n'),
    });

    expect(
      notes.filter((note) => {
        return note.includes('relative link');
      }),
    ).toEqual([]);
  });

  test('nothing is rewritten: the prose and the rule text keep their links as written', () => {
    const result = run({
      read: files({
        rules: `${RULES}\nSee [a](knowledge/a.md).\n| **W-02** | See [b](knowledge/b.md). |\n`,
      }),
      readme: '# Rules - x\n',
    });
    const changes = result.ok ? result.changes : [];

    const text = (path: string): string => {
      return (
        changes.find((change) => {
          return change.path === path;
        })?.text ?? ''
      );
    };

    expect(text('.agents/rules/README.md')).toContain('See [a](knowledge/a.md).');
    expect(text('.agents/rules/write/general/W-02.md')).toContain('See [b](knowledge/b.md).');
  });
});

describe('the rules-tree codemod reads a fence, a heading and a comment as Markdown does', () => {
  test('a fence is closed by its own marker only: a shorter or another fence inside stays inside', () => {
    const tilde = '~~~md\n```\n# inside\n| ID | Rule |\n|---|---|\n| W-77 | not a rule |\n```\n~~~';
    const long = '````md\n```\n# inside\n```\n````';
    const readme = readmeOf({ rules: `${RULES}\n${tilde}\n\n${long}\n\n## After\n\nText.\n` });

    expect(readme).toContain(tilde);
    expect(readme).toContain(long);
    expect(readme).toContain('### After');
  });

  test('a line that starts with a closed triple-backtick span opens no fence', () => {
    const rules = `${RULES.replace('# Agent rules\n', '')}\n\`\`\`foo\`\`\` is a span.\n\n| ID | Rule |\n|---|---|\n| **W-05** | After the span. |\n`;
    const result = run({ read: files({ rules }), readme: '# Rules - x\n' });
    const paths = (result.ok ? result.changes : []).map((change) => {
      return change.path;
    });

    expect(paths).toContain('.agents/rules/write/general/W-05.md');
  });

  test('the contents marker inside a fence is text', () => {
    const fenced = '```md\n<!-- okf:generated:contents start -->\nkept\n```';

    expect(readmeOf({ rules: `${RULES}\n${fenced}\n` })).toContain(fenced);
  });

  test('stacked headings above a generated table all go, a heading of level 6 too', () => {
    const readme = readmeOf({
      rules: `# Agent rules\n\n## Project rules\n\n### W - Write\n\n###### Detail\n\n| ID | Rule |\n|---|---|\n| **W-05** | A rule. |\n\nProse.\n`,
    });

    expect(readme).toContain('Prose.');
    expect(readme).not.toContain('Project rules');
    expect(readme).not.toContain('Detail');
  });

  test('a heading of level 6 stays when it names prose', () => {
    expect(readmeOf({ rules: `${RULES}\n###### Note\n\nText.\n` })).toContain('###### Note');
  });

  test('a comment above the title does not keep the title', () => {
    const readme = readmeOf({ rules: `<!-- generated by hand -->\n\n${RULES}` });

    expect(readme).not.toContain('Agent rules');
  });
});

describe('the rules-tree codemod, reverse', () => {
  const treeOf = (ids: string[]): Record<string, string> => {
    return Object.fromEntries(
      ids.map((id) => {
        return [
          `.agents/rules/code/general/${id}.md`,
          `---\nid: ${id}\n---\n\n# T\n\nRule ${id}.\n`,
        ];
      }),
    );
  };

  test('a rule in either ID form goes into the table before its file is deleted', () => {
    const tree = treeOf(['C10-001', 'C-19']);
    const result = run({ read: tree, tree: Object.keys(tree), isReverse: true });
    const table = result.ok
      ? (result.changes.find((change) => {
          return change.path === '.agents/rules.md';
        })?.text ?? '')
      : '';

    expect(table).toContain('| **C10-001** | Rule C10-001. |');
    expect(table).toContain('| **C-19** | Rule C-19. |');
  });

  test('a rule whose letter has no group is refused, never deleted', () => {
    const tree = treeOf(['X10-001', 'C-19']);
    const result = run({ read: tree, tree: Object.keys(tree), isReverse: true });

    expect(result.ok).toBe(false);
    expect(result.ok ? '' : result.reason).toContain('X10-001');
  });

  test('the tree becomes the file of tables again, with the rows and the AGENTS.md row as they were', () => {
    const forward = run({ read: files({ rules: `Prose.\n\n${RULES}` }), readme: '# Rules - x\n' });
    const changes = forward.ok ? forward.changes : [];
    const readme = changes.find((change) => {
      return change.path === '.agents/rules/README.md';
    })?.text;
    const tree = Object.fromEntries(
      changes
        .filter((change) => {
          return (
            change.text !== undefined &&
            change.path.startsWith('.agents/rules/') &&
            change.path !== '.agents/rules/README.md'
          );
        })
        .map((change) => {
          return [change.path, change.text ?? ''];
        }),
    );
    const back = run({
      read: {
        'AGENTS.md':
          changes.find((change) => {
            return change.path === 'AGENTS.md';
          })?.text ?? '',
        '.agents/rules/README.md': readme ?? '',
        ...tree,
      },
      tree: Object.keys(tree),
      isReverse: true,
    });

    expect(readme).toContain('Prose.');
    expect(back.ok).toBe(true);

    const result = back.ok ? back.changes : [];
    const table =
      result.find((change) => {
        return change.path === '.agents/rules.md';
      })?.text ?? '';

    expect(
      RuleParser.extractRows({ markdown: table }).map((row) => {
        return row.replace(/\s+/g, ' ');
      }),
    ).toEqual([
      '| **W-00** | **Never sign a commit.** No trailer; a pipe \\| in text stays. | |',
      "| **W-01** | **Git writes happen on the user's word.** Approval for one task never carries over. | |",
      '| **C-01** | Extends V-C05-001. A bare ID of the project. | lint |',
    ]);
    expect(
      result.find((change) => {
        return change.path === 'AGENTS.md';
      })?.text,
    ).toBe(AGENTS);
    expect(
      result.some((change) => {
        return change.path === '.agents/rules/README.md';
      }),
    ).toBe(false);
    expect(
      result
        .filter((change) => {
          return change.text === undefined;
        })
        .map((change) => {
          return change.path;
        }),
    ).toEqual(Object.keys(tree));
  });
});

describe('the rules-tree codemod, forward then reverse', () => {
  test('a rule with links in its text and its enforcement cell comes back as it was written', () => {
    const rules = [
      '| **W-00** | See [doc](knowledge/x.md#top) and [up](../docs/a.md). | [guard](knowledge/g.md "the guard") |',
      '| **C-01** | See [a rule](rules/write/general/W-00.md) and [web](https://example.com). | lint |',
      '',
    ].join('\n');
    const forward = run({ read: files({ rules }) });
    const changes = forward.ok ? forward.changes : [];
    const tree = Object.fromEntries(
      changes
        .filter((change) => {
          return change.text !== undefined && change.path.startsWith('.agents/rules/');
        })
        .map((change) => {
          return [change.path, change.text ?? ''];
        }),
    );

    expect(tree['.agents/rules/write/general/W-00.md']).toContain('](knowledge/x.md#top)');

    const back = run({ read: tree, tree: Object.keys(tree), isReverse: true });
    const table =
      (back.ok ? back.changes : []).find((change) => {
        return change.path === '.agents/rules.md';
      })?.text ?? '';

    expect(
      RuleParser.extractRows({ markdown: table }).map((row) => {
        return row.replace(/\s+/g, ' ');
      }),
    ).toEqual([
      '| **W-00** | See [doc](knowledge/x.md#top) and [up](../docs/a.md). | [guard](knowledge/g.md "the guard") |',
      '| **C-01** | See [a rule](rules/write/general/W-00.md) and [web](https://example.com). | lint |',
    ]);
  });
});

describe('the rules-tree codemod through the command (A10, A13)', () => {
  test('it moves a project, a second run changes nothing, the reverse restores the table, and sync reports no base change', () => {
    const root = createProject({ files: files() });

    runCli({ args: ['project', 'sync'], cwd: root });

    const before = JSON.parse(readFileSync(join(root, ManifestConstants.FILE), 'utf8')).rules;
    const moved = runCodemod({ root });

    expect(moved.code).toBe(0);
    expect(existsSync(join(root, '.agents/rules.md'))).toBe(false);
    expect(existsSync(join(root, '.agents/rules/write/general/W-00.md'))).toBe(true);
    expect(ProjectRules.rowsOf({ root })).toHaveLength(3);

    const readme = readFileSync(join(root, '.agents/rules/README.md'), 'utf8');
    const again = runCodemod({ root });

    expect(again.stdout).toContain('nothing to do');
    expect(readFileSync(join(root, '.agents/rules/README.md'), 'utf8')).toBe(readme);

    const synced = runCli({ args: ['project', 'sync'], cwd: root });
    const after = JSON.parse(readFileSync(join(root, ManifestConstants.FILE), 'utf8')).rules;

    expect(synced.code).toBe(0);
    expect(synced.stderr).not.toMatch(/^ {2}(?:added|changed|removed) +V-/m);
    expect(after.base).toEqual(before.base);
    expect(before.project).toBe('.agents/rules.md');
    expect(after.project).toBe('.agents/rules');

    const reversed = runCodemod({ root, isReverse: true });

    expect(reversed.code).toBe(0);
    expect(readFileSync(join(root, 'AGENTS.md'), 'utf8')).toContain('(.agents/rules.md)');
    expect(
      RuleParser.extractRows({ markdown: readFileSync(join(root, '.agents/rules.md'), 'utf8') }),
    ).toHaveLength(3);
    expect(ProjectRules.treeFiles({ root })).toEqual([]);
    expect(existsSync(join(root, '.agents/rules/write'))).toBe(false);
  }, 60_000);

  test('a rule file that a build/ line in .gitignore hides gets a negation, and doctor flags it without one', () => {
    const root = createProject({
      files: {
        ...files({ rules: '| **B-01** | Bun only. |\n| **W-01** | Ask first. |\n' }),
        '.gitignore': 'build/\n',
      },
    });

    Bun.spawnSync(['git', 'init', '-q'], { cwd: root });

    const moved = runCodemod({ root });

    expect(moved.code).toBe(0);
    expect(moved.stdout).toContain('.gitignore: !/.agents/rules/build/ added');
    expect(readFileSync(join(root, '.gitignore'), 'utf8')).toBe('build/\n!/.agents/rules/build/\n');
    expect(GitFiles.ignored({ root, paths: ['.agents/rules/build/general/B-01.md'] })).toEqual([]);

    writeFileSync(join(root, '.gitignore'), 'build/\n');

    const doctor = runCli({ args: ['project', 'doctor'], cwd: root });

    expect(doctor.stdout + doctor.stderr).toContain(
      "git ignores this rule file, so it is never committed - add '!/.agents/rules/build/'",
    );
  }, 60_000);

  test('a refused file writes nothing and exits 2', () => {
    const root = createProject({ files: files({ rules: '| D-05 | a |\n' }) });
    const result = runCodemod({ root });

    expect(result.code).toBe(2);
    expect(result.stderr).toContain('nothing was written');
    expect(existsSync(join(root, '.agents/rules/write'))).toBe(false);
  });

  test('a project rule with broken frontmatter fails with the file and the fix, as a base rule does', () => {
    const root = createProject({ files: files() });

    mkdirSync(join(root, '.agents/rules/write/general'), { recursive: true });
    writeFileSync(
      join(root, '.agents/rules/write/general/W-09.md'),
      '---\nid: W-09\ntitle: "T"\n---\n\n# T\n\nA rule.\n',
    );

    expect(() => {
      return ProjectRules.rowsOf({ root });
    }).toThrow(/W-09\.md \| Fix the frontmatter: description/);

    writeFileSync(
      join(root, '.agents/rules/write/general/W-09.md'),
      '---\nid: W-09\ntitle: "T"\ndescription: "D"\ngroup: code\ntopic: general\n---\n\n# T\n\nA rule.\n',
    );

    expect(() => {
      return ProjectRules.rowsOf({ root });
    }).toThrow(/Put it in write\/general\/W-09\.md/);
  });

  test('a base and a project rule with the same body give the same statement', () => {
    const body = '\n# T\n\nOne statement\nover two lines.\n\n## Why\n\nBecause.\n';
    const directory = join(createProject({ files: {} }), 'rules');

    const write = (opts: { id: string; folder: string }): string => {
      const file = join(directory, opts.folder, 'write', 'general', `${opts.id}.md`);

      mkdirSync(join(directory, opts.folder, 'write', 'general'), { recursive: true });
      writeFileSync(
        file,
        `---\nid: ${opts.id}\ntitle: "T"\ndescription: "D"\ngroup: write\ntopic: general\nenforcement: "SOFT"\n---\n${body}`,
      );

      return file;
    };

    const parse = (opts: { file: string; folder: string; idPattern: RegExp }) => {
      return RuleFiles.parse({
        file: opts.file,
        directory: join(directory, opts.folder),
        idPattern: opts.idPattern,
        isEnforcementRequired: true,
      });
    };

    const base = parse({
      file: write({ id: 'V-W-90', folder: 'base' }),
      folder: 'base',
      idPattern: /^V-W-\d{2}$/,
    });
    const project = parse({
      file: write({ id: 'W-90', folder: 'project' }),
      folder: 'project',
      idPattern: /^W-\d{2}$/,
    });

    expect(base.sentence).toBe('One statement over two lines.');
    expect(project.sentence).toBe(base.sentence);
    expect(project.body).toBe(base.body);
  });

  test('the tree is read for the rules block and by the project readers', () => {
    const root = createProject({ files: files() });

    mkdirSync(join(root, '.agents/rules/write/general'), { recursive: true });
    writeFileSync(
      join(root, '.agents/rules/write/general/W-09.md'),
      '---\nid: W-09\ntitle: "T"\ndescription: "D"\ngroup: write\ntopic: general\n---\n\n# T\n\nA rule.\n',
    );

    expect(ProjectRules.pathOf({ root })).toBe('.agents/rules');
    expect(ProjectRules.rowsOf({ root })).toEqual(['| W-09 | A rule. |']);
  });
});
