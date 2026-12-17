import { afterAll, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { Assets, HEAD_JS, PAGE_JS } from '../../visualize/assets.ts';
import { ProjectTheme } from '../../visualize/theme.ts';
import { SpecPage, VisualizeSpecSchema, VisualizeLimits } from '../../visualize/index.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';
import { fullSpec } from './spec.fixture.ts';
import { renderSpec } from './render.helper.ts';

afterAll(removeProjects);

/** The page's own sheet for the default theme: the tokens first, then the rules. */
const PAGE_CSS = ((): string => {
  const resolved = ProjectTheme.resolve({});

  if (!resolved.ok) {
    throw new Error(resolved.problems.join('; '));
  }

  return Assets.pageCss({ tokens: ProjectTheme.tokensCss({ theme: resolved.theme }) });
})();

const render = (spec: Record<string, unknown>) => {
  return renderSpec(spec);
};

const rendered = (spec: Record<string, unknown>): string => {
  const result = render(spec);

  if (!result.ok) {
    throw new Error(result.problems.join('; '));
  }

  return result.page.html;
};

const problems = (spec: Record<string, unknown>): string[] => {
  const result = render(spec);

  return result.ok ? [] : result.problems;
};

const withFlow = (change: (flow: Record<string, unknown[]>) => void): Record<string, unknown> => {
  const spec = fullSpec();
  const flow = spec['flow'] as Record<string, unknown[]>;

  change(flow);

  return spec;
};

describe('the spec', () => {
  test('a minimal spec renders: a title, a status and a verdict', () => {
    const html = rendered({
      schemaVersion: 1,
      title: 'T',
      status: { state: 'info' },
      verdict: 'V',
    });

    expect(html).toContain('<h1>T</h1>');
    expect(html).toContain('For information');
    expect(html).not.toContain('How it flows');
  });

  test('the full spec renders every section', () => {
    const html = rendered(fullSpec());

    for (const part of [
      'How it flows',
      'Before / After',
      'Decisions needed',
      'Evidence',
      'Risks',
      'Log',
      'Links',
      'Healthy?',
    ]) {
      expect(html).toContain(part);
    }

    expect(html).toContain('data-node="check"');
    expect(html).toContain('data-edge="check&gt;file"');
  });

  test.each([
    [{ surprise: 1 }, 'surprise'],
    [{ schemaVersion: 2 }, 'schemaVersion'],
    [{ status: { state: 'fine' } }, 'status.state'],
    [{ title: '' }, 'title'],
    [{ links: [{ label: 'x', href: 'http://example.com' }] }, 'links'],
    [{ links: [{ label: 'x', href: 'javascript:alert(1)' }] }, 'links'],
    [{ links: [{ label: 'x', href: 'data:text/html,hi' }] }, 'links'],
    [{ asOf: 'yesterday' }, 'asOf'],
    [{ decisions: [] }, 'decisions'],
    [{ evidence: [{ claim: 'c', probe: 'p', result: 'r', label: 'sure' }] }, 'evidence'],
  ])('%j is refused, naming %s', (change, where) => {
    const found = problems({ ...fullSpec(), ...change });

    expect(found.length).toBeGreaterThan(0);
    expect(found.join('\n')).toContain(where);
  });

  test('text that is not JSON is refused with the parse error', () => {
    const result = SpecPage.renderText({ text: '{ nope' });

    expect(result.ok).toBe(false);
    expect(!result.ok && result.problems[0]).toContain('not valid JSON');
  });

  test('too many boxes, too many arrows, too many steps and too many decisions are refused', () => {
    const nodes = Array.from({ length: VisualizeLimits.MAX_NODES + 1 }, (_, index) => {
      return {
        id: `n${index}`,
        label: 'x',
        row: Math.floor(index / 9),
        col: index % 9,
      };
    });

    expect(problems({ ...fullSpec(), flow: { nodes } }).join('\n')).toContain('flow.nodes');

    const edges = Array.from({ length: VisualizeLimits.MAX_EDGES + 1 }, () => {
      return {
        from: 'n0',
        to: 'n1',
        label: 'x',
      };
    });

    expect(
      problems({ ...fullSpec(), flow: { nodes: nodes.slice(0, 3), edges } }).join('\n'),
    ).toContain('flow.edges');
    expect(
      problems({
        ...fullSpec(),
        decisions: Array.from({ length: 6 }, () => {
          return {
            question: 'q',
            recommended: 'r',
            changes: 'c',
          };
        }),
      }).join('\n'),
    ).toContain('decisions');
  });

  test('a repeated id, a shared cell, an edge to nowhere, a loop and a step on nothing are each named', () => {
    const duplicate = problems(
      withFlow((flow) => {
        return flow['nodes']?.push({ id: 'user', label: 'x', row: 3, col: 3 });
      }),
    );
    const shared = problems(
      withFlow((flow) => {
        return flow['nodes']?.push({ id: 'extra', label: 'x', row: 0, col: 0 });
      }),
    );
    const dangling = problems(
      withFlow((flow) => {
        return flow['edges']?.push({ from: 'user', to: 'nowhere', label: 'x' });
      }),
    );
    const loop = problems(
      withFlow((flow) => {
        return flow['edges']?.push({ from: 'user', to: 'user', label: 'x' });
      }),
    );
    const twice = problems(
      withFlow((flow) => {
        return flow['edges']?.push({ from: 'user', to: 'form', label: 'again' });
      }),
    );
    const step = problems(
      withFlow((flow) => {
        return flow['steps']?.push({
          title: 's',
          note: 'n',
          nodes: ['ghost'],
          edges: ['user>ghost'],
        });
      }),
    );

    expect(duplicate.join('\n')).toContain("id 'user' is used twice");
    expect(shared.join('\n')).toContain('both in row 0, col 0');
    expect(dangling.join('\n')).toContain("'nowhere', which is not a node");
    expect(loop.join('\n')).toContain('loops to itself');
    expect(twice.join('\n')).toContain('is drawn twice');
    expect(step.join('\n')).toContain("node 'ghost' does not exist");
    expect(step.join('\n')).toContain("edge 'user>ghost' does not exist");
  });

  test('an arrow through a box, a corner on a box, two arrows on one line and a long arrow label are refused', () => {
    const grid = (nodes: Record<string, unknown>[], edges: Record<string, unknown>[]) => {
      return {
        ...fullSpec(),
        flow: { nodes, edges, steps: [] },
      };
    };

    const box = (id: string, row: number, col: number) => {
      return { id, label: id, row, col };
    };

    const through = problems(
      grid([box('a', 0, 0), box('b', 0, 1), box('d', 0, 2)], [{ from: 'a', to: 'd', label: 'x' }]),
    );
    const corner = problems(
      grid([box('a', 0, 0), box('b', 0, 1), box('c', 1, 1)], [{ from: 'a', to: 'c', label: 'x' }]),
    );
    const both = problems(
      grid(
        [box('a', 0, 0), box('b', 0, 1)],
        [
          { from: 'a', to: 'b', label: 'x' },
          { from: 'b', to: 'a', label: 'y' },
        ],
      ),
    );
    const clear = problems(
      grid([box('a', 0, 0), box('c', 1, 1)], [{ from: 'a', to: 'c', label: 'goes down' }]),
    );
    const long = problems(
      grid([box('a', 0, 0), box('b', 0, 1)], [{ from: 'a', to: 'b', label: 'x'.repeat(21) }]),
    );

    expect(through.join('\n')).toContain("through box 'b'");
    expect(corner.join('\n')).toContain("through box 'b'");
    expect(both.join('\n')).toContain('run on the same line');
    expect(clear).toEqual([]);
    expect(long.join('\n')).toContain('flow.edges.0.label');
  });

  test('blank text, a line break and a bidi control are refused', () => {
    for (const title of ['   ', 'a\nb', 'a\u202Eb']) {
      expect(problems({ ...fullSpec(), title }).join('\n')).toContain('title');
    }
  });

  test('the printed schema accepts the worked spec and names the closed sets and https', () => {
    const schema = JSON.parse(SpecPage.specSchemaText());
    const required: string[] = schema.properties.flow.required;

    expect(schema.required).not.toContain('language');
    expect(required).not.toContain('edges');
    expect(schema.properties.status.properties.state.pattern).toContain('blocked');
    expect(schema.properties.links.items.properties.href.pattern).toContain('https');
    expect(schema.properties.language).toBeUndefined();
  });

  test('the JSON Schema can be printed and names the title', () => {
    const schema = JSON.parse(SpecPage.specSchemaText());

    expect(schema.properties.title.type).toBe('string');
    expect(schema.additionalProperties).toBe(false);
    expect(VisualizeSpecSchema.safeParse(fullSpec()).success).toBe(true);
  });
});

describe('the page is safe by construction', () => {
  test('everything the spec says is escaped, never markup', () => {
    const hostile = '<img src=x onerror=alert(2)> & "q" \'s\'';
    const html = rendered({
      ...fullSpec(),
      title: hostile,
      verdict: hostile,
      flow: {
        nodes: [{ id: 'a', label: hostile, sublabel: hostile, detail: hostile, row: 0, col: 0 }],
        edges: [],
        steps: [{ title: hostile, note: hostile, nodes: ['a'], edges: [] }],
      },
    });

    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img src=x onerror=alert(2)&gt;');
    expect(html).toContain('&quot;q&quot;');
    // The steps ride in a JSON block that cannot close its own tag.
    const block =
      /<script type="application\/json" id="steps">(.*?)<\/script>/s.exec(html)?.[1] ?? '';

    expect(block).not.toContain('<');
    expect(JSON.parse(block)[0].title).toBe(hostile);
  });

  test('the policy allows only the page own style and script, by hash, and nothing else', () => {
    const html = rendered(fullSpec());
    const policy = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)?.[1] ?? '';

    const hash = (text: string): string => {
      return `'sha256-${createHash('sha256').update(text).digest('base64')}'`;
    };

    expect(policy).toContain('default-src &#39;none&#39;');
    const style = /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? '';

    // The style is the page's own sheet and the rules this page needs; the policy holds the hash of exactly that text.
    expect(style.startsWith(PAGE_CSS)).toBe(true);
    expect(policy).toContain(hash(style).replaceAll("'", '&#39;'));
    expect(policy).toContain(hash(PAGE_JS).replaceAll("'", '&#39;'));
    expect(policy).toContain(hash(HEAD_JS).replaceAll("'", '&#39;'));
    expect(html).toContain(`<script>${PAGE_JS}</script>`);
    expect(html).toContain(`<script>${HEAD_JS}</script>`);
    expect(policy).not.toContain('unsafe');
  });

  test("no request at view time: no link tag, image, import, font, url() or absolute address except the reader's links", () => {
    const html = rendered(fullSpec());
    const withoutLinks = html
      .replace(/<a href="[^"]*"[^>]*>/g, '')
      .replaceAll('marker-end="url(#a)"', '');

    for (const bad of [
      '<link',
      '<img',
      '<iframe',
      '<object',
      '@import',
      'url(',
      '@font-face',
      'fetch(',
      'XMLHttpRequest',
      'http://',
      'https://',
    ]) {
      expect(withoutLinks, bad).not.toContain(bad);
    }

    expect(html).toContain('rel="noopener noreferrer"');
  });

  test('the page script sets text with textContent only', () => {
    expect(PAGE_JS).not.toContain('innerHTML');
    expect(PAGE_JS).not.toContain('eval(');
    expect(PAGE_JS).not.toContain('document.write');
  });

  test('the final state needs no script and no motion: print and reduced motion are handled', () => {
    expect(PAGE_CSS).toContain('prefers-reduced-motion:reduce');
    expect(PAGE_CSS).toContain('@media print');
    expect(PAGE_CSS).toContain('prefers-color-scheme:light');
    // Without script the steps are a plain list and every step shows its note.
    expect(rendered(fullSpec())).toContain('<ol class="steps">');
    expect(rendered(fullSpec())).toContain('<p class="explain">');
  });
});

describe('a step note cannot close the page script block', () => {
  test('</script> and an HTML comment in a note stay inside the JSON', () => {
    const note = '</script><!-- <script>alert(1)</script>';
    const html = rendered({
      ...fullSpec(),
      flow: {
        nodes: [{ id: 'a', label: 'a', row: 0, col: 0 }],
        edges: [],
        steps: [{ title: 't', note, nodes: ['a'], edges: [] }],
      },
    });
    const block =
      /<script type="application\/json" id="steps">(.*?)<\/script>/s.exec(html)?.[1] ?? '';

    expect(JSON.parse(block)[0].note).toBe(note);
    // The head script, the steps data and the page script: no more.
    expect(html.match(/<script/g)?.length).toBe(3);
  });
});

describe('an error arrow', () => {
  test('has its own red arrowhead: a marker does not inherit the arrow colour', () => {
    const html = rendered(
      withFlow((flow) => {
        return flow['edges']?.push({
          from: 'digest',
          to: 'user',
          label: 'fails',
          variant: 'error',
        });
      }),
    );

    expect(html).toContain('marker-end="url(#e)"');
    expect(html).toContain('<marker id="e"');
    expect(PAGE_CSS).toContain('marker .bad{fill:var(--bad)}');
  });
});

describe('the page words', () => {
  test('are English, and a spec replaces any of them - the owner own language is a setting', () => {
    const html = rendered({
      ...fullSpec(),
      language: 'fr',
      chrome: {
        flow: 'Comment ca circule',
        statusStates: { ok: 'En bonne voie' },
        evidenceLabels: { verified: 'verifie' },
      },
    });

    expect(html).toContain('<html lang="fr">');
    expect(html).toContain('Comment ca circule');
    expect(html).toContain('En bonne voie');
    expect(html).toContain('verifie');
    expect(html).toContain('Decisions needed');
    expect(html).toContain('Evidence');
  });

  test('an unknown word key or a non-string is refused', () => {
    expect(problems({ ...fullSpec(), chrome: { nonsense: 'x' } }).length).toBeGreaterThan(0);
    expect(problems({ ...fullSpec(), chrome: { flow: 3 } }).length).toBeGreaterThan(0);
  });
});

describe('the page reads the answer first', () => {
  test('the header, the contents, your actions, the decisions, the steps, then the rest, and the footer last', () => {
    const html = rendered(fullSpec());

    const at = (part: string): number => {
      return html.indexOf(part);
    };

    const order = [
      'class="head"',
      'class="toc"',
      'id="next"',
      'id="decisions"',
      'id="minimap"',
      'id="flow"',
      'id="evidence"',
      'class="foot"',
    ].map(at);

    expect(
      order.every((index) => {
        return index >= 0;
      }),
    ).toBe(true);
    expect(
      [...order].sort((a, b) => {
        return a - b;
      }),
    ).toEqual(order);
    expect(html).toContain('What you need to do');
    expect(html).toContain('<a href="#decisions">Decisions needed <span>· 1</span></a>');
    expect(html).toContain('<a href="#minimap">Steps <span>· 1/3 done</span></a>');
  });

  test('the page has no dark slab, no kicker, no tiles of its own and no title in the top bar', () => {
    const html = rendered(fullSpec());

    expect(html).not.toContain('class="slab');
    expect(html).not.toContain('class="kick"');
    expect(html).not.toContain('class="tiles"');
    expect(html).not.toMatch(/<header class="top">.*<b class="ttl"/);
    expect(html).not.toContain('id="present"');
  });

  test('the head carries the state as an icon, a colour and a word', () => {
    const html = rendered(fullSpec());

    expect(html).toMatch(/<span class="chip c-ok">.*?<span>On track<\/span>/);
    expect(rendered({ ...fullSpec(), status: { state: 'blocked' } })).toMatch(
      /<span class="chip c-bad">.*?<span>Blocked<\/span>/,
    );
    expect(
      rendered({ ...fullSpec(), status: { state: 'warn', label: 'Waiting for you' } }),
    ).toContain('<span>Waiting for you</span>');
  });

  test('every step is a row with an icon and a word, done rows are muted and the next one is marked', () => {
    const html = rendered(fullSpec());

    expect(html).toContain('<li class="srow c-ok done">');
    expect(html).toContain('<li class="srow c-info next">');
    expect(html).toContain('<li class="srow c-mut">');
    expect(html).toContain('<span class="vh">in progress</span>');

    const french = rendered({
      ...fullSpec(),
      chrome: { minimap: 'Ou en sont les choses', minimapStates: { done: 'fait' } },
    });

    expect(french).toContain('Ou en sont les choses');
    expect(french).toContain('<span class="vh">fait</span>');
  });

  test('a status the minimap does not know, an empty minimap and a long task are refused', () => {
    const row = { task: 'T', status: 'done' };

    expect(problems({ ...fullSpec(), minimap: [{ ...row, status: 'almost' }] }).join()).toContain(
      'minimap',
    );
    expect(problems({ ...fullSpec(), minimap: [] }).join()).toContain('minimap');
    expect(
      problems({ ...fullSpec(), minimap: [{ ...row, task: 'x'.repeat(41) }] }).join(),
    ).toContain('minimap');
    expect(
      problems({ ...fullSpec(), minimap: [{ ...row, note: 'x'.repeat(81) }] }).join(),
    ).toContain('minimap');
    expect(problems({ ...fullSpec(), minimap: [{ ...row, extra: 1 }] }).join()).toContain(
      'minimap',
    );
  });

  test('a title is at most 60 characters, and a spec cannot have tiles or a muted title', () => {
    expect(problems({ ...fullSpec(), title: 'x'.repeat(61) }).join()).toContain('title');
    expect(problems({ ...fullSpec(), tiles: [] }).join()).toContain('tiles');
    expect(problems({ ...fullSpec(), titleMuted: 'x' }).join()).toContain('titleMuted');
  });

  test('evidence tags differ in shape as well as in word, and tables name each cell for a phone', () => {
    const html = rendered({
      ...fullSpec(),
      risks: [{ risk: 'R', impact: 'I', fallback: 'F' }],
    });

    expect(html).toMatch(/class="badge ev-verified">/);
    expect(html).toContain('.ev-inferred{--c:var(--warn)');
    expect(html).toContain('<table class="stack">');
    expect(html).toContain('data-label="Risk"');
    expect(html).toContain('.stack td[data-label]::before{content:attr(data-label)');
  });

  test('a flow is also a list for a phone, and the figure gives way to it before its text drops under 12 px', () => {
    const html = rendered(fullSpec());

    expect(html).toContain('<ol class="path">');
    expect(html).toContain('<span class="verb main">');
    // The figure is as wide as its boxes and its arrow labels need; 92% of that, plus the page padding, is the width below which the list shows.
    const width = Number(/class="fig f(\d+)p32"/.exec(html)?.[1]);

    expect(width).toBeGreaterThan(400);
    expect(html).toContain(
      `@media (max-width:${Math.ceil(width * 0.92) + 66 + 32}px){.fig.f${width}p32{display:none}`,
    );
    expect(html).toContain(`.fig.f${width}p32~.path`);
  });

  test('there is no inline style anywhere: the page policy would block it', () => {
    expect(rendered(fullSpec())).not.toMatch(/ style=/);
  });

  test('print shows the figure and not the phone list', () => {
    expect(PAGE_CSS).toContain(
      '.fig{overflow:visible;display:block!important}.path,.path-detail{display:none!important}',
    );
    expect(PAGE_CSS).toContain('[data-slide]{display:block!important');
  });
});

describe('the size', () => {
  test('a page that uses every section stays far under the cap, and says its size', () => {
    const result = render(fullSpec());

    expect(result.ok && result.page.bytes).toBeLessThan(60 * 1024);
    expect(
      result.ok &&
        result.page.checks.some((check) => {
          return check.startsWith('size ');
        }),
    ).toBe(true);
    expect(result.ok && result.page.warnings).toEqual([]);
  });

  test('a page past the cap is refused: two pages, not one dense page', () => {
    const long = 'x'.repeat(VisualizeLimits.MAX_SENTENCE);

    const rows = <T>(row: T): T[] => {
      return Array.from({ length: VisualizeLimits.MAX_ROWS_PER_TABLE }, () => {
        return row;
      });
    };

    const result = render({
      ...fullSpec(),
      evidence: rows({ claim: long, probe: long, result: long, label: 'verified' }),
      risks: rows({ risk: long, impact: long, fallback: long }),
      log: rows({ date: '2026-10-25', text: long }),
      beforeAfter: {
        before: { title: 'b', items: rows({ text: long }) },
        after: { title: 'a', items: rows({ text: long }) },
      },
      flow: {
        nodes: Array.from({ length: 25 }, (_, index) => {
          return {
            id: `n${index}`,
            label: 'x',
            detail: 'd'.repeat(VisualizeLimits.MAX_DETAIL),
            row: Math.floor(index / 5),
            col: index % 5,
          };
        }),
        edges: [],
        steps: [],
      },
    });

    expect(result.ok).toBe(false);
    expect(!result.ok && result.problems[0]).toContain('two pages, not one dense page');
  });
});

describe('SpecPage.write', () => {
  const project = (): string => {
    const root = createProject({ files: { '.gitignore': '.agents/local/\n' } });

    mkdirSync(join(root, '.agents/local'), { recursive: true });

    return root;
  };

  test('writes inside .agents/local/prototypes/ and leaves no partial file', () => {
    const root = project();
    const result = SpecPage.write({ root, name: 'status', html: '<p>a</p>' });

    expect(result.ok && result.path).toBe(join(root, '.agents/local/prototypes/status.html'));
    expect(readFileSync(join(root, '.agents/local/prototypes/status.html'), 'utf8')).toBe(
      '<p>a</p>',
    );
    expect(readdirSync(join(root, '.agents/local/prototypes'))).toEqual(['status.html']);
  });

  test('a second write replaces the first whole', () => {
    const root = project();

    SpecPage.write({ root, name: 'status', html: 'one' });
    SpecPage.write({ root, name: 'status', html: 'two' });

    expect(readFileSync(join(root, '.agents/local/prototypes/status.html'), 'utf8')).toBe('two');
  });

  test('without .agents/local/, or through a symlink, it refuses and writes nothing outside', () => {
    const none = createProject({ files: {} });
    const outside = createProject({ files: {} });
    const linked = createProject({ files: {} });
    const prototypes = createProject({ files: {} });

    mkdirSync(join(linked, '.agents'), { recursive: true });
    symlinkSync(outside, join(linked, '.agents/local'));
    mkdirSync(join(prototypes, '.agents/local'), { recursive: true });
    symlinkSync(outside, join(prototypes, '.agents/local/prototypes'));

    for (const root of [none, linked, prototypes]) {
      expect(SpecPage.write({ root, name: 'x', html: 'x' }).ok).toBe(false);
    }

    expect(readdirSync(outside)).toEqual([]);
  });

  test('a planted .partial symlink is never followed, and a dangling prototypes link is a refusal', () => {
    const root = project();
    const outside = createProject({ files: { 'victim.txt': 'keep' } });
    const dangling = project();

    mkdirSync(join(root, '.agents/local/prototypes'), { recursive: true });
    symlinkSync(
      join(outside, 'victim.txt'),
      join(root, '.agents/local/prototypes/x.html.1.partial'),
    );
    expect(SpecPage.write({ root, name: 'x', html: 'new' }).ok).toBe(true);
    expect(readFileSync(join(outside, 'victim.txt'), 'utf8')).toBe('keep');

    symlinkSync(join(outside, 'missing'), join(dangling, '.agents/local/prototypes'));
    expect(SpecPage.write({ root: dangling, name: 'x', html: 'new' }).ok).toBe(false);
  });

  test('page names become safe file names', () => {
    expect(SpecPage.pageNameOf({ name: 'My Status.json' })).toBe('my-status');
    expect(SpecPage.pageNameOf({ name: '../../etc/passwd' })).toBe('passwd');
    expect(SpecPage.pageNameOf({ name: '...' })).toBeUndefined();
    expect(SpecPage.pageNameOf({ name: 'a'.repeat(200) })?.length).toBe(64);
    expect(SpecPage.pageNameOf({ name: `${'a'.repeat(63)}-b` })).toBe('a'.repeat(63));
  });
});

describe('vulcan page new', () => {
  const setup = (): { root: string; spec: string } => {
    const root = createProject({
      files: { '.gitignore': '.agents/local/\n', 'package.json': '{}' },
    });

    mkdirSync(join(root, '.agents/local'), { recursive: true });
    writeFileSync(join(root, 'status.json'), JSON.stringify(fullSpec()));

    return { root, spec: 'status.json' };
  };

  test('writes the page, prints its path, and says which checks ran and which did not', () => {
    const { root, spec } = setup();
    const result = runCli({ args: ['page', 'new', spec], cwd: root });

    expect(result.code).toBe(0);
    expect(result.stdout.trim()).toBe(join(root, '.agents/local/prototypes/status.html'));
    expect(result.stderr).toContain('checks that ran:');
    expect(result.stderr).toContain('not run here: a browser check at 390 and 1280 px');
    expect(existsSync(join(root, '.agents/local/prototypes/status.html'))).toBe(true);
  });

  test('--out names the page; a bad spec writes nothing and lists every problem; the last good page stays', () => {
    const { root, spec } = setup();

    expect(runCli({ args: ['page', 'new', spec, '--out', 'Round Status'], cwd: root }).code).toBe(
      0,
    );
    expect(existsSync(join(root, '.agents/local/prototypes/round-status.html'))).toBe(true);

    writeFileSync(
      join(root, 'bad.json'),
      JSON.stringify({ ...fullSpec(), title: '', verdict: '', surprise: 1 }),
    );

    const before = readFileSync(join(root, '.agents/local/prototypes/round-status.html'), 'utf8');
    const result = runCli({
      args: ['page', 'new', 'bad.json', '--out', 'round-status'],
      cwd: root,
    });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('nothing was written');
    expect(result.stderr).toContain('title');
    expect(result.stderr).toContain('verdict');
    expect(readFileSync(join(root, '.agents/local/prototypes/round-status.html'), 'utf8')).toBe(
      before,
    );
  });

  test('a directory, a missing --out value, a repeated --out and an unnamable file are refused in one line', () => {
    const { root, spec } = setup();

    mkdirSync(join(root, 'folder.json'));
    writeFileSync(join(root, '.json'), JSON.stringify(fullSpec()));

    for (const args of [
      ['page', 'new', 'folder.json'],
      ['page', 'new', spec, '--out'],
      ['page', 'new', spec, '--out', '--schema'],
      ['page', 'new', spec, '--out', 'a', '--out', 'b'],
      ['page', 'new', '.json'],
    ]) {
      const result = runCli({ args, cwd: root });

      expect(result.code, args.join(' ')).toBe(1);
      expect(result.stderr).not.toContain('at ');
      expect(result.stderr).not.toContain('undefined');
    }

    expect(readdirSync(join(root, '.agents/local'))).not.toContain('prototypes');
  });

  test('--schema prints the JSON Schema and needs no project', () => {
    const result = runCli({ args: ['page', 'schema'], cwd: createProject({ files: {} }) });

    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout).properties.verdict.type).toBe('string');
  });

  test('a missing file, a missing argument and a missing .agents/local/ are each a clear refusal', () => {
    const { root } = setup();
    const bare = createProject({ files: { 'a.json': JSON.stringify(fullSpec()) } });

    expect(runCli({ args: ['page', 'new', 'missing.json'], cwd: root }).stderr).toContain(
      'is not a file',
    );
    expect(runCli({ args: ['page', 'new'], cwd: root }).code).toBe(1);
    expect(runCli({ args: ['page', 'new', 'a.json'], cwd: bare }).stderr).toContain(
      'run vulcan project sync first',
    );
    expect(runCli({ args: ['page', 'new', 'a.json', '--bogus'], cwd: root }).code).not.toBe(0);
  });
});
