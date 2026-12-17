import { afterAll, describe, expect, test } from 'bun:test';
import { chmodSync, mkdirSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BASE_DIRECTORY } from '../../common/index.ts';
import { DoctorChecks, DoctorRunner, SkillLint } from '../../doctor/index.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

const lines = (opts: { count: number }): string => {
  return Array.from({ length: opts.count }, (_unused, index) => {
    return `Line ${index + 1}.`;
  }).join('\n');
};

const SKILL = (opts: { name?: string; description?: string; body?: string }): string => {
  return `---\nname: ${opts.name ?? 'checking-links'}\ndescription: ${opts.description ?? 'Checks every link in the docs. Use when the user asks to check links.'}\n---\n\n# Checking links\n\n${opts.body ?? 'Run the checker.'}\n`;
};

const lintOf = (opts: { files: Record<string, string> }): string[] => {
  const root = createProject({ files: opts.files });

  return SkillLint.lint({ directory: join(root, 'skill') });
};

describe('SkillLint.lint', () => {
  test('a short, flat skill with a good name and description passes', () => {
    expect(
      lintOf({ files: { 'skill/SKILL.md': SKILL({}), 'skill/references/a.md': '# A\n' } }),
    ).toEqual([]);
  });

  test('the name and description follow the published rules (positive controls)', () => {
    expect(lintOf({ files: { 'skill/SKILL.md': SKILL({ name: 'Claude_Helper' }) } })).toEqual([
      "SKILL.md: name 'Claude_Helper' - at most 64 characters of a-z, 0-9 and hyphens, never 'claude' or 'anthropic'",
    ]);
    expect(
      lintOf({ files: { 'skill/SKILL.md': SKILL({ description: 'Use <tool> often.' }) } }),
    ).toEqual(['SKILL.md: the description must be 1-1024 characters with no XML tags']);
  });

  test('frontmatter YAML that does not parse is reported with its line, never a crash', () => {
    const broken =
      '---\nname: checking-links\ndescription: Checks links.\nargument-hint: [a] [b]\n---\n\n# Checking links\n';
    const problems = lintOf({ files: { 'skill/SKILL.md': broken } });

    expect(problems).toHaveLength(1);
    expect(problems[0]).toStartWith('SKILL.md: the frontmatter is not valid YAML');
    expect(problems[0]).toContain('line 4');
  });

  test.each([
    [
      'CRLF line endings',
      (text: string) => {
        return text.replace(/\n/g, '\r\n');
      },
    ],
    [
      'fence lines ending in spaces',
      (text: string) => {
        return text.replace(/^---$/gm, '--- ');
      },
    ],
  ])('the frontmatter of a skill with %s is read', (_name, written) => {
    expect(lintOf({ files: { 'skill/SKILL.md': written(SKILL({})) } })).toEqual([]);
  });

  test('a frontmatter closed at the end of the file is read', () => {
    const text = '---\nname: checking-links\ndescription: Checks links.\n---';

    expect(lintOf({ files: { 'skill/SKILL.md': text } })).toEqual([]);
  });

  test('SKILL.md stays under 500 lines', () => {
    expect(lintOf({ files: { 'skill/SKILL.md': SKILL({ body: lines({ count: 520 }) }) } })).toEqual(
      [
        'SKILL.md: the body is 523 lines - keep it under 500, move detail into reference files',
        'SKILL.md: 527 lines and no contents list in its first 30 lines - an agent may read only the first lines',
      ],
    );
  });

  test('the lines of a CRLF frontmatter are not counted in the body', () => {
    const text = SKILL({ body: lines({ count: 520 }) }).replace(/\n/g, '\r\n');

    expect(lintOf({ files: { 'skill/SKILL.md': text } })[0]).toBe(
      'SKILL.md: the body is 523 lines - keep it under 500, move detail into reference files',
    );
  });

  test('a file over 100 lines opens with a contents list', () => {
    const long = `# Long\n\n${lines({ count: 120 })}\n`;

    expect(
      lintOf({ files: { 'skill/SKILL.md': SKILL({}), 'skill/references/long.md': long } }),
    ).toEqual([
      'references/long.md: 122 lines and no contents list in its first 30 lines - an agent may read only the first lines',
    ]);
    expect(
      lintOf({
        files: {
          'skill/SKILL.md': SKILL({}),
          'skill/references/long.md': long.replace(
            '# Long\n',
            '# Long\n\n**Contents**\n\n- [A](#a)\n',
          ),
        },
      }),
    ).toEqual([]);
  });

  test('references stay one level deep from SKILL.md', () => {
    expect(
      lintOf({
        files: {
          'skill/SKILL.md': SKILL({ body: 'See [a](references/a.md).' }),
          'skill/references/a.md': '# A\n\nSee [b](b.md).\n',
          'skill/references/b.md': '# B\n',
        },
      }),
    ).toEqual([
      'references/a.md links references/b.md - link every reference from SKILL.md, one level deep',
    ]);
  });

  test('a skill that runs scripts lists what they need', () => {
    expect(
      lintOf({ files: { 'skill/SKILL.md': SKILL({}), 'skill/check.ts': 'export {};\n' } }),
    ).toEqual([
      'SKILL.md: the skill runs scripts and has no ## Requirements section - name what they need',
    ]);
    expect(
      lintOf({
        files: {
          'skill/SKILL.md': SKILL({ body: '## Requirements\n\nBun 1.4.' }),
          'skill/check.ts': 'export {};\n',
        },
      }),
    ).toEqual([]);
  });
});

describe('doctor [skills]', () => {
  test('lints every project skill, and a nested skill is reported - sync links flat skills only', async () => {
    const root = createProject({
      files: {
        '.configs/vulcan.config.mts': 'export default {};\n',
        '.agents/skills/checking-links/SKILL.md': SKILL({ name: 'Bad Name' }),
        '.agents/skills/group/inner/SKILL.md': SKILL({}),
      },
    });
    const result = await DoctorRunner.runChecks({ root });
    const messages = result
      .filter((violation) => {
        return violation.check === DoctorChecks.SKILLS;
      })
      .map((violation) => {
        return `${violation.file}: ${violation.message}`;
      });

    expect(messages).toEqual([
      ".agents/skills/checking-links: SKILL.md: name 'Bad Name' - at most 64 characters of a-z, 0-9 and hyphens, never 'claude' or 'anthropic'",
      '.agents/skills/group: skills are flat - sync links .agents/skills/<name> only; move group/inner up to .agents/skills/inner',
    ]);
  });

  test('every skill VULCAN ships passes its own lint', () => {
    const shipped = readdirSync(join(BASE_DIRECTORY, 'skills'));

    expect(shipped.length).toBeGreaterThan(1);
    expect(
      shipped.flatMap((name) => {
        return SkillLint.lint({ directory: join(BASE_DIRECTORY, 'skills', name) }).map(
          (problem) => {
            return `${name}: ${problem}`;
          },
        );
      }),
    ).toEqual([]);
  });
});

describe('doctor [skills] - a project skill named like a shipped one', () => {
  test('fails, and suggests a rename the project owns', async () => {
    const root = createProject({
      files: {
        '.configs/vulcan.config.mts': "export default { project: { name: 'shop' } };\n",
        '.agents/skills/vulz-research/SKILL.md': SKILL({ name: 'vulz-research' }),
      },
    });
    const result = await DoctorRunner.runChecks({ root });
    const messages = result
      .filter((violation) => {
        return violation.check === DoctorChecks.SKILLS;
      })
      .map((violation) => {
        return violation.message;
      });

    expect(messages).toContain(
      "'vulz-research' is a shipped skill - rename the project skill, for example to 'shop-research'",
    );
  });

  test('fails for any name with the shipped prefix, so a later shipped skill cannot collide', async () => {
    const root = createProject({
      files: {
        '.configs/vulcan.config.mts': "export default { project: { name: 'shop' } };\n",
        '.agents/skills/vulz-deploy/SKILL.md': SKILL({ name: 'vulz-deploy' }),
      },
    });
    const result = await DoctorRunner.runChecks({ root });
    const messages = result
      .filter((violation) => {
        return violation.check === DoctorChecks.SKILLS;
      })
      .map((violation) => {
        return violation.message;
      });

    expect(messages).toContain(
      "'vulz-deploy' takes the 'vulz-' prefix of shipped skills - rename the project skill, for example to 'shop-deploy'",
    );
  });
});

const isRoot = process.getuid?.() === 0;

const skillMessagesOf = async (opts: { root: string }): Promise<string[]> => {
  const violations = await DoctorRunner.runChecks({ root: opts.root });

  return violations
    .filter((violation) => {
      return violation.check === DoctorChecks.SKILLS;
    })
    .map((violation) => {
      return `${violation.file}: ${violation.message}`;
    });
};

const projectWithGoodSkill = (): { root: string; skills: string } => {
  const root = createProject({
    files: {
      '.configs/vulcan.config.mts': 'export default {};\n',
      '.agents/skills/good-skill/SKILL.md': SKILL({ name: 'good-skill' }),
    },
  });

  return { root, skills: join(root, '.agents', 'skills') };
};

describe('doctor [skills] - an entry that cannot be read is a finding, never a crash', () => {
  test('a link to nothing is reported, and the good skill beside it is still linted', async () => {
    const { root, skills } = projectWithGoodSkill();

    symlinkSync('/nonexistent/skill', join(skills, 'ghost'));

    const result = await skillMessagesOf({ root });
    expect(result).toEqual(['.agents/skills/ghost: ghost is a link to nothing: remove it']);
  });

  test('a dead link into the shipped skills says sync takes it back, or the owner removes it', async () => {
    const { root, skills } = projectWithGoodSkill();

    symlinkSync(join(BASE_DIRECTORY, 'skills', 'retired-skill'), join(skills, 'retired-skill'));

    const result2 = await skillMessagesOf({ root });
    expect(result2).toEqual([
      '.agents/skills/retired-skill: retired-skill is a link to nothing: run bun node_modules/.bin/vulcan project sync (it removes the links it made), or remove it',
    ]);
  });

  test('a link loop is reported', async () => {
    const { root, skills } = projectWithGoodSkill();

    symlinkSync('loop', join(skills, 'loop'));

    const result3 = await skillMessagesOf({ root });
    expect(result3).toEqual(['.agents/skills/loop: loop is a link loop: remove it']);
  });

  test.skipIf(isRoot)('a directory the user cannot read is reported', async () => {
    const { root, skills } = projectWithGoodSkill();
    const locked = join(skills, 'locked');

    mkdirSync(locked);
    writeFileSync(join(locked, 'SKILL.md'), SKILL({ name: 'locked' }));
    chmodSync(locked, 0o000);

    try {
      const result4 = await skillMessagesOf({ root });
      expect(result4).toEqual([
        '.agents/skills/locked: locked is not readable: fix its permissions, or remove it',
      ]);
    } finally {
      chmodSync(locked, 0o755);
    }
  });

  test.skipIf(isRoot)(
    'an unreadable SKILL.md and an unreadable reference are one finding each',
    async () => {
      const { root, skills } = projectWithGoodSkill();
      const first = join(skills, 'first');
      const second = join(skills, 'second');

      mkdirSync(join(second, 'references'), { recursive: true });
      mkdirSync(first);
      writeFileSync(join(first, 'SKILL.md'), SKILL({ name: 'first' }));
      writeFileSync(join(second, 'SKILL.md'), SKILL({ name: 'second' }));
      writeFileSync(join(second, 'references', 'a.md'), '# A\n');
      chmodSync(join(first, 'SKILL.md'), 0o000);
      chmodSync(join(second, 'references', 'a.md'), 0o000);

      try {
        const result5 = await skillMessagesOf({ root });
        expect(result5).toEqual([
          '.agents/skills/first: SKILL.md: not readable: fix its permissions, or remove it',
          '.agents/skills/second: references/a.md: not readable: fix its permissions, or remove it',
        ]);
      } finally {
        chmodSync(join(first, 'SKILL.md'), 0o644);
        chmodSync(join(second, 'references', 'a.md'), 0o644);
      }
    },
  );

  test('a link to nothing inside a skill is reported by lint and the other rules still run', () => {
    const root = createProject({
      files: { 'skill/SKILL.md': SKILL({ name: 'Bad Name' }), 'skill/references/a.md': '# A\n' },
    });

    symlinkSync('/nonexistent/file.md', join(root, 'skill', 'references', 'gone.md'));

    expect(SkillLint.lint({ directory: join(root, 'skill') })).toEqual([
      "SKILL.md: name 'Bad Name' - at most 64 characters of a-z, 0-9 and hyphens, never 'claude' or 'anthropic'",
      'references/gone.md: a link to nothing: remove it',
    ]);
  });

  test('a link through a regular file (ENOTDIR) is a finding, never a crash', async () => {
    const { root, skills } = projectWithGoodSkill();

    writeFileSync(join(root, 'some-file'), 'x');
    symlinkSync(join(root, 'some-file', 'x'), join(skills, 'ghost'));

    const result = await skillMessagesOf({ root });
    expect(result).toEqual(['.agents/skills/ghost: ghost is a link to nothing: remove it']);
  });

  test('.agents/skills as a file is one finding', async () => {
    const root = createProject({
      files: { '.configs/vulcan.config.mts': 'export default {};\n', '.agents/skills': 'x' },
    });

    const result = await skillMessagesOf({ root });
    expect(result).toEqual(['.agents/skills: .agents/skills is a file, not a folder: remove it']);
  });

  test.skipIf(isRoot)('.agents/skills that cannot be read is one finding', async () => {
    const { root, skills } = projectWithGoodSkill();

    chmodSync(skills, 0o000);

    try {
      const result = await skillMessagesOf({ root });
      expect(result).toEqual([
        '.agents/skills: .agents/skills is not readable: fix its permissions, or remove it',
      ]);
    } finally {
      chmodSync(skills, 0o755);
    }
  });

  test('a SKILL.md that is a folder, and a SKILL.md link to nothing, are findings', async () => {
    const { root, skills } = projectWithGoodSkill();

    mkdirSync(join(skills, 'folder', 'SKILL.md'), { recursive: true });
    mkdirSync(join(skills, 'dead'));
    symlinkSync('/nonexistent/SKILL.md', join(skills, 'dead', 'SKILL.md'));

    const result = await skillMessagesOf({ root });
    expect(result).toEqual([
      '.agents/skills/dead: SKILL.md: a link to nothing: remove it',
      '.agents/skills/folder: SKILL.md is not a file: remove it',
    ]);
  });
});
