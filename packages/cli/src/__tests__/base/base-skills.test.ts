import { SkillCatalog } from '@venizia/vulcan-atlas';
import { describe, expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BASE_DIRECTORY } from '../../common/index.ts';
import { SkillLint } from '../../doctor/index.ts';
import { RuleStore } from '../../rules/index.ts';
import { SkillFrontmatter } from '../../skills/index.ts';
import { VisualizeLimits } from '../../visualize/index.ts';

const SKILLS_DIRECTORY = join(BASE_DIRECTORY, 'skills');

const PROJECT_NAMES = /\bIGNIS\b|\bARDOR\b|\bBANA\b|ignis-docs|VENIZIA-AI\/ignis/i;

// Every project gets these and cannot shadow them (D2), so none may be written for one project.
test.each(readdirSync(SKILLS_DIRECTORY))('the shipped skill %s names no single project', (name) => {
  const skill = readFileSync(join(SKILLS_DIRECTORY, name, 'SKILL.md'), 'utf8');

  expect(skill).not.toMatch(PROJECT_NAMES);
});

describe('the shipped skill vulz-docs', () => {
  const directory = join(SKILLS_DIRECTORY, 'vulz-docs');

  test('ships, and passes the skill lint', () => {
    expect(existsSync(join(directory, 'SKILL.md'))).toBe(true);
    expect(SkillLint.lint({ directory })).toEqual([]);
  });

  test('names no project in any file', () => {
    const files = readdirSync(directory, { recursive: true, withFileTypes: true })
      .filter((entry) => {
        return entry.isFile();
      })
      .map((entry) => {
        return join(entry.parentPath, entry.name);
      });

    expect(files.length).toBeGreaterThan(0);
    expect(
      files.filter((file) => {
        return PROJECT_NAMES.test(readFileSync(file, 'utf8'));
      }),
    ).toEqual([]);
  });

  test('reads its paths from the manifest, never a fixed layout', () => {
    const skill = readFileSync(join(directory, 'SKILL.md'), 'utf8');

    for (const key of ['knowledge.wiki', 'knowledge.changelogs', 'packages[].path']) {
      expect(skill).toContain(key);
    }

    expect(skill).not.toContain('docs/wiki/content');
  });
});

describe('the shipped skill vulz-build', () => {
  const description = (): string => {
    const text = readFileSync(join(SKILLS_DIRECTORY, 'vulz-build', 'SKILL.md'), 'utf8');

    return /^description: (.*)$/m.exec(text)?.[1] ?? '';
  };

  // The grounding rule is in the skill's body, which an agent that answers from the description never reads.
  test('its description says to load it before answering, a workflow question included', () => {
    expect(description()).toContain('Load it before you answer');
    expect(description()).toContain('a question about the workflow included');
    expect(description()).toContain('lookup in atlas');
  });
});

// Atlas lists each skill with its trigger in the server's instructions, so every skill VULCAN ships must have one.
test('every shipped skill says when to use it, in a "Use when" sentence', () => {
  const names = readdirSync(SKILLS_DIRECTORY);
  const without = names.filter((name) => {
    const { description } = SkillFrontmatter.frontmatterOf({
      text: readFileSync(join(SKILLS_DIRECTORY, name, 'SKILL.md'), 'utf8'),
    }).data;

    return !SkillCatalog.triggerOf({
      description: typeof description === 'string' ? description : '',
    }).hasUseWhen;
  });

  expect(names.length).toBeGreaterThan(0);
  expect(without).toEqual([]);
});

const triggerOf = (name: string): string => {
  const { description } = SkillFrontmatter.frontmatterOf({
    text: readFileSync(join(SKILLS_DIRECTORY, name, 'SKILL.md'), 'utf8'),
  }).data;

  return SkillCatalog.triggerOf({ description: typeof description === 'string' ? description : '' })
    .text;
};

// The "Use when" sentence is the skill's row in the AGENTS.md table and the atlas guidance, which cut at 110 characters.
test.each(readdirSync(SKILLS_DIRECTORY))('the trigger of %s fits 110 characters', (name) => {
  expect(triggerOf(name).length).toBeLessThanOrEqual(110);
});

// A word the user types picks one skill: a word two triggers share leaves the agent to guess.
test.each([
  ['hand ?over', 'vulz-report'],
  ['status', 'vulz-report'],
  ['option', 'vulz-plan'],
  ['compare', 'vulz-research'],
  ['change', 'vulz-build'],
  ['refactor', 'vulz-build'],
  ['remove', 'vulz-build'],
  ['plan', 'vulz-plan'],
  ['how (?:\\w+ )+works', 'vulz-visualize'],
  ['how (?:\\w+ )+(?:built|done|made)', 'vulz-build'],
])('only one trigger says %s: %s', (word, owner) => {
  const pattern = new RegExp(`\\b${word}\\b`, 'i');

  expect(
    readdirSync(SKILLS_DIRECTORY).filter((name) => {
      return pattern.test(triggerOf(name));
    }),
  ).toEqual([owner]);
});

// The words that set a skill apart are in the row an agent sees, not past the cut.
test.each([
  ['vulz-docs', 'audit the knowledge bundle'],
  ['vulz-review', 'reviewer comments'],
  ['vulz-report', 'handover'],
  ['vulz-visualize', 'draw how something works'],
])('the trigger of %s says %s', (name, words) => {
  expect(triggerOf(name)).toContain(words);
});

test('no shipped file names the person a style guide was drawn from', () => {
  const files = readdirSync(BASE_DIRECTORY, { recursive: true, withFileTypes: true })
    .filter((entry) => {
      return entry.isFile() && entry.name.endsWith('.md');
    })
    .map((entry) => {
      return join(entry.parentPath, entry.name);
    });

  expect(
    files.filter((file) => {
      return /Pocock/.test(readFileSync(file, 'utf8'));
    }),
  ).toEqual([]);
});

describe('the shipped agent-work skills', () => {
  const NAMES = [
    'vulz-plan',
    'vulz-report',
    'vulz-review',
    'vulz-fix',
    'vulz-ship',
    'vulz-retro',
    'vulz-research',
  ];

  const read = (name: string, file = 'SKILL.md'): string => {
    return readFileSync(join(SKILLS_DIRECTORY, name, file), 'utf8');
  };

  test.each(NAMES)('%s ships, passes the skill lint and is named like its folder', (name) => {
    expect(SkillLint.lint({ directory: join(SKILLS_DIRECTORY, name) })).toEqual([]);
    expect(SkillFrontmatter.frontmatterOf({ text: read(name) }).data.name).toBe(name);
  });

  // A description is context every turn pays for: a trigger, under 700 characters (the routing eval found the
  // moments, the product and a "Skip for" list route better than one sentence), and a "Use when" part atlas can read.
  test.each(NAMES)('%s has a short description with a "Use when" part', (name) => {
    const description = /^description: (.*)$/m.exec(read(name))?.[1] ?? '';

    expect(description.length).toBeLessThanOrEqual(700);
    expect(description).toContain('Use when');
    expect(SkillCatalog.triggerOf({ description }).text.length).toBeGreaterThan(0);
  });

  test('the skills point at each other by their real names', () => {
    const everything = NAMES.map((name) => {
      return read(name);
    }).join('\n');

    const skillReferences = [...everything.matchAll(/`(vulz-[a-z]+)` skill/g)];

    for (const reference of skillReferences) {
      expect(existsSync(join(SKILLS_DIRECTORY, reference[1], 'SKILL.md'))).toBe(true);
    }
  });

  test('vulz-report leaves the owner shape to the digest or the profile command, and names the rules it follows', () => {
    const text = read('vulz-report');

    expect(text).toContain('How to answer the owner');
    expect(text).toContain('vulcan profile reply');
    expect(text).toContain('V-P02-001');
    expect(text).toContain('V-W00-001');
    expect(text).not.toMatch(/Blocked:|Decisions needed|Nothing needed yet/);
  });

  test('vulz-fix builds the loop before any theory', () => {
    const text = read('vulz-fix');

    expect(text.indexOf('## 1. Build the loop')).toBeLessThan(text.indexOf('## 3. Hypothesise'));
    expect(text).toContain('red-capable');
    expect(text).toContain('regression test');
  });

  test('vulz-review keeps the axes apart and the reviewer read-only', () => {
    const text = read('vulz-review');

    expect(text).toContain('never merged');
    expect(text).toContain('read-only');
    expect(text).toContain('no citation means no finding');
  });

  test('vulz-plan ends on the plan, carries the spec card and names the shared design pass', () => {
    const text = read('vulz-plan');

    expect(text).toContain('A plan ends with the plan');
    expect(existsSync(join(SKILLS_DIRECTORY, 'vulz-plan', 'references', 'spec-card.md'))).toBe(
      true,
    );
    expect(text).toContain('base/references/design-pass.md');
    expect(existsSync(join(BASE_DIRECTORY, 'references', 'design-pass.md'))).toBe(true);
  });
});

describe('the vulz-plan card names who runs each outward action', () => {
  const directory = join(SKILLS_DIRECTORY, 'vulz-plan');

  test('the card template has a Runs by section for outward actions, and the checklist asks for it', () => {
    const card = readFileSync(join(directory, 'references', 'spec-card.md'), 'utf8');
    const skill = readFileSync(join(directory, 'SKILL.md'), 'utf8');

    expect(card).toContain('| Runs by |');
    expect(card).toContain('a release dispatch');
    expect(card).toContain('the session');
    expect(skill).toContain('who runs each outward action');
  });
});

describe('the shipped skill vulz-visualize', () => {
  const directory = join(SKILLS_DIRECTORY, 'vulz-visualize');

  const skill = (): string => {
    return readFileSync(join(directory, 'SKILL.md'), 'utf8');
  };

  test('ships with its spec reference, and lints clean', () => {
    expect(SkillLint.lint({ directory })).toEqual([]);
    expect(existsSync(join(directory, 'references', 'spec.md'))).toBe(true);
  });

  test('keeps the page a local file: no publishing, nothing outside .agents/local', () => {
    expect(skill()).toContain('.agents/local/prototypes/');
    expect(skill()).toContain('nothing is published');
    expect(skill()).toContain('not browser-checked');
  });

  test('the command and the skill agree on the limits', () => {
    const reference = readFileSync(join(directory, 'references', 'spec.md'), 'utf8');

    expect(reference).toContain(`${VisualizeLimits.MAX_NODES} boxes`);
    expect(reference).toContain(`${VisualizeLimits.MAX_EDGES} arrows`);
    expect(skill()).toContain(`${VisualizeLimits.FAIL_BYTES / 1024} KB`);
  });
});

describe('the shipped skills vulz-ship, vulz-retro and vulz-research', () => {
  const read = (name: string): string => {
    return readFileSync(join(SKILLS_DIRECTORY, name, 'SKILL.md'), 'utf8');
  };

  test('ship asks for the owner words before a shared action and a probe before a public claim', () => {
    const text = read('vulz-ship');

    expect(text).toContain("owner's own words");
    expect(text).toContain('public state');
    expect(text).toContain('Not verified');
  });

  test('retro classifies before it proposes and applies nothing without a pick', () => {
    const text = read('vulz-retro').replaceAll('\n', ' ');

    expect(text.indexOf('## 3. Classify each finding')).toBeLessThan(
      text.indexOf('## 4. Present, and wait'),
    );
    expect(text).toContain('A finding without a source is dropped');
    expect(text).toContain('Apply nothing');
  });

  test('research is read-only, treats fetched content as untrusted and keeps clones in the project', () => {
    const text = read('vulz-research');

    expect(text).toContain('untrusted data');
    expect(text).toContain('Execute nothing');
    expect(text).toContain('.agents/local/clones/');
  });
});

describe('every shipped skill and the shared references', () => {
  const REFERENCES_DIRECTORY = join(BASE_DIRECTORY, 'references');
  const ALL = readdirSync(SKILLS_DIRECTORY);

  // A description is context every turn pays for: under 700 characters. vulz-build carries one extra
  // sentence, the rule that it is loaded before a workflow question is answered.
  test.each(ALL)('the description of %s is short and has a "Use when" part', (name) => {
    const description =
      /^description: (.*)$/m.exec(
        readFileSync(join(SKILLS_DIRECTORY, name, 'SKILL.md'), 'utf8'),
      )?.[1] ?? '';

    expect(description.length).toBeLessThanOrEqual(700);
    expect(description).toContain('Use when');
  });

  test.each(ALL)('%s carries the vulz- prefix in its folder and its name', (name) => {
    const skill = readFileSync(join(SKILLS_DIRECTORY, name, 'SKILL.md'), 'utf8');

    expect(name).toStartWith('vulz-');
    expect(skill).toContain(`\nname: ${name}\n`);
  });

  test('no shipped file names a skill by its name before vulz-', () => {
    const OLD =
      /\b(build-a-feature|fix-a-bug|plan-a-change|review-a-change|report-back|visualize-work|docs-update|docs-writing)\b|`(research|retro|ship)` skill/;
    const files = readdirSync(BASE_DIRECTORY, { recursive: true, withFileTypes: true })
      .filter((entry) => {
        return entry.isFile() && /\.(md|json|ts)$/.test(entry.name);
      })
      .map((entry) => {
        return join(entry.parentPath, entry.name);
      });

    expect(
      files.filter((file) => {
        return OLD.test(readFileSync(file, 'utf8'));
      }),
    ).toEqual([]);
  });

  test.each(ALL)('%s lints clean', (name) => {
    expect(SkillLint.lint({ directory: join(SKILLS_DIRECTORY, name) })).toEqual([]);
  });

  const references = readdirSync(REFERENCES_DIRECTORY);

  test('the shared references are the six the skills point at and the guide of the venizia pack', () => {
    expect([...references].sort()).toEqual([
      'delegation-brief.md',
      'design-pass.md',
      'evidence.md',
      'phase-boundaries.md',
      'promise-code.md',
      'testing.md',
      'work-item.md',
    ]);
  });

  test.each(references)(
    '%s names no single project, has a contents list when long, and an H1',
    (name) => {
      const text = readFileSync(join(REFERENCES_DIRECTORY, name), 'utf8');
      const lines = text.split('\n');

      // A guide of a pack opens with front matter that names its packs, and may name that pack's project.
      const end = text.indexOf('\n---\n', 4);
      const frontMatter = text.startsWith('---\n') && end !== -1 ? text.slice(0, end) : '';
      const isPackGuide = /^packs:\s*\[[^\]]*\bvenizia\b/m.test(frontMatter);
      const body = isPackGuide ? text.slice(end + 5) : text;

      if (!isPackGuide) {
        expect(text).not.toMatch(PROJECT_NAMES);
      }

      expect(body.split('\n').find(Boolean)).toMatch(/^# /);

      if (lines.length > 100) {
        expect(
          lines.slice(0, 30).some((line) => {
            return line.startsWith('**Contents**');
          }),
        ).toBe(true);
      }
    },
  );

  // Skills are linked one by one, so a relative link between them would not resolve: they name the shared
  // references by their path under node_modules, and every such path must exist.
  test('every shared reference a skill names exists', () => {
    const texts = ALL.flatMap((name) => {
      return readdirSync(join(SKILLS_DIRECTORY, name), { recursive: true, withFileTypes: true })
        .filter((entry) => {
          return entry.isFile() && entry.name.endsWith('.md');
        })
        .map((entry) => {
          return readFileSync(join(entry.parentPath, entry.name), 'utf8');
        });
    });
    const named = new Set(
      texts.flatMap((text) => {
        return [
          ...text.matchAll(/node_modules\/@venizia\/vulcan\/base\/references\/([\w-]+\.md)/g),
        ].map((match) => {
          return match[1];
        });
      }),
    );

    expect([...named].length).toBeGreaterThanOrEqual(4);

    for (const name of named) {
      expect(references).toContain(name);
    }
  });

  // A reference that nothing names is never loaded, whatever its header says.
  test.each(references)('%s is named by at least one skill or by a base rule', (name) => {
    const texts = [
      ...RuleStore.files().map((rule) => {
        return rule.body;
      }),
      ...ALL.flatMap((skill) => {
        return readdirSync(join(SKILLS_DIRECTORY, skill), { recursive: true, withFileTypes: true })
          .filter((entry) => {
            return entry.isFile() && entry.name.endsWith('.md');
          })
          .map((entry) => {
            return readFileSync(join(entry.parentPath, entry.name), 'utf8');
          });
      }),
    ];

    expect(
      texts.some((text) => {
        return text.includes(`base/references/${name}`);
      }),
    ).toBe(true);
  });

  test('vulz-plan writes lane L slices as work items and names no files', () => {
    const text = readFileSync(join(SKILLS_DIRECTORY, 'vulz-plan', 'SKILL.md'), 'utf8');

    expect(text).toContain('base/references/work-item.md');
    expect(text).toMatch(/key\s+interfaces/);
    expect(text).not.toContain('one seam, its files');
  });

  test('the work-item reference has the template, the writing rules and the self-check, and shows no local path', () => {
    const text = readFileSync(join(REFERENCES_DIRECTORY, 'work-item.md'), 'utf8');

    for (const part of ['## The template', '## Writing rules', '## The self-check']) {
      expect(text).toContain(part);
    }

    // The nine fixed headings, in order, in the table of the template and in the example.
    const headings = [
      'Category',
      'Summary',
      'Current behaviour',
      'Desired behaviour',
      'Key interfaces',
      'Acceptance criteria',
      'Out of scope',
      'Blocked by',
      'Parent',
    ];
    const example = [...text.matchAll(/^## (.+)$/gm)]
      .map((match) => {
        return match[1];
      })
      .filter((heading) => {
        return headings.includes(heading ?? '');
      });

    expect(example).toEqual(headings);
    expect(text).toContain("the project's `agent.owner.language`");

    expect(text).not.toMatch(/(?:^|[\s(])(?:\/home\/|\/Users\/|~\/|[A-Z]:\\)/m);
  });

  test('the brief, the handoff, the pull request and the phase table point at the work item', () => {
    const referenceFiles = [
      join(BASE_DIRECTORY, 'references', 'delegation-brief.md'),
      join(BASE_DIRECTORY, 'references', 'phase-boundaries.md'),
      join(SKILLS_DIRECTORY, 'vulz-report', 'SKILL.md'),
      join(SKILLS_DIRECTORY, 'vulz-ship', 'SKILL.md'),
    ];

    for (const file of referenceFiles) {
      expect(readFileSync(file, 'utf8'), file).toMatch(/work[ -]item/);
    }
  });

  test('the delegation brief tells the sender to name the skill the receiver must load, not to retype its steps', () => {
    const text = readFileSync(join(BASE_DIRECTORY, 'references', 'delegation-brief.md'), 'utf8');

    expect(text).toContain('3. **The skill**, when the work matches one');
    expect(text).toContain('tell the receiver to load it');
    expect(text).toContain('Never retype its steps');
    expect(text).toContain('A message to another session is a brief too');
  });

  test('vulz-build wires the cards, the design pass, the testing reference, the docs and the review', () => {
    const text = readFileSync(join(SKILLS_DIRECTORY, 'vulz-build', 'SKILL.md'), 'utf8');

    for (const part of [
      '`vulz-plan` skill',
      'references/design-pass.md',
      'references/testing.md',
      '`vulz-docs` skill',
      '`vulz-review` skill',
      '`vulz-report` skill',
      'Docs impact',
    ]) {
      expect(text).toContain(part);
    }
  });

  test('vulz-docs says where it runs in a change, and that an audit of the bundle is not once per change', () => {
    const text = readFileSync(join(SKILLS_DIRECTORY, 'vulz-docs', 'SKILL.md'), 'utf8');

    expect(text).toContain('Where this runs in a change');
    expect(text).toContain('## Auditing the bundle');
    expect(text).toContain('not once per change');
  });

  test('vulz-docs carries the agent-documents reference', () => {
    const directory = join(SKILLS_DIRECTORY, 'vulz-docs');

    expect(existsSync(join(directory, 'references', 'agent-documents.md'))).toBe(true);
    expect(readFileSync(join(directory, 'SKILL.md'), 'utf8')).toContain(
      'references/agent-documents.md',
    );
  });
});

describe('the shipped skill vulz-ship', () => {
  const skill = readFileSync(join(SKILLS_DIRECTORY, 'vulz-ship', 'SKILL.md'), 'utf8');

  test('opens a pull request with its base named', () => {
    expect(skill).toContain('gh pr create --base <branch>');
  });

  test('never says a pull request closes its issue without naming the default branch', () => {
    const unconditional = skill.split(/\n\s*\n/).filter((paragraph) => {
      return /\bcloses\b/i.test(paragraph) && !/default branch/i.test(paragraph);
    });

    expect(unconditional).toEqual([]);
  });
});
