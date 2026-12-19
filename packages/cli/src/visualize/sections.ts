import { SpecArchitecture } from './architecture.ts';
import { SpecCharts } from './charts.ts';
import { ChangeKinds, MinimapStates, NodeStates } from './constants.ts';
import type { TChangeKind, TChrome } from './constants.ts';
import { SpecDiagrams } from './diagrams.ts';
import type { IDrawing } from './diagrams.ts';
import { GridSpans } from './grid-span.ts';
import { IconSet } from './icons.ts';
import { Labels } from './labels.ts';
import { FigureLayout } from './layout.ts';
import type { TVisualizeSpec } from './schema.ts';
import { SourceRefs } from './sources.ts';
import type { ISectionContext } from './common/index.ts';

/** The numeral column and the gap of an explainer step: space a step diagram does not have beside the text. */
const EXPLAINER_INSET = 128;

/** The padding of a figure's frame (`.win`) on both sides: space the figure does not have. */
const WIN_FRAME = 32;

/** JSON for a `<script type="application/json">`: nothing in it can close the tag or start a comment. */
const jsonForScript = (opts: { value: unknown }): string => {
  return JSON.stringify(opts.value)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
    .replaceAll(' ', '\\u2028')
    .replaceAll(' ', '\\u2029');
};

/** One variant of an arrow as a short line, drawn with the same rules as the arrows of the figure. */
const variantSwatch = (opts: { variant: string }): string => {
  return `<svg class="lg" viewBox="0 0 44 12" aria-hidden="true"><g class="edge ${FigureLayout.escapeText({ value: opts.variant })}"><path d="M0 6H44"/></g></svg>`;
};

const dots = (opts: { score: number }): string => {
  return `<span class="dots" role="img" aria-label="${opts.score} / 5">${Array.from(
    { length: 5 },
    (_, index) => {
      return `<i${index < opts.score ? ' class="on"' : ''}></i>`;
    },
  ).join('')}</span>`;
};

export class SpecSections {
  /** The word of a state in the page's language. */
  static stateWord(opts: { chrome: TChrome; state: string }): string {
    return (
      Labels.wordOf({ words: opts.chrome.minimapStates, key: MinimapStates.keyOf(opts.state) }) ??
      opts.state
    );
  }

  /** A state as an icon and a word. */
  static chip(opts: { chrome: TChrome; state: string; size?: number; label?: string }): string {
    return `<span class="chip c-${NodeStates.toneOf(opts.state)}">${SpecCharts.stateIcon({ state: opts.state, size: opts.size ?? 16 })}<span>${FigureLayout.escapeText({ value: opts.label ?? SpecSections.stateWord(opts) })}</span></span>`;
  }

  /** The contents line: the parts that exist, in the order of the page, each with the count a reader wants first. */
  static sectionLinks(opts: {
    spec: TVisualizeSpec;
    chrome: TChrome;
  }): { id: string; title: string; count?: string }[] {
    const { spec, chrome } = opts;
    const done = (spec.minimap ?? []).filter((row) => {
      return row.status === 'done';
    }).length;
    const parts: [unknown, string, string, string?][] = [
      [spec.actions ?? spec.strip, 'next', chrome.next],
      [
        spec.decisions,
        'decisions',
        chrome.decisions,
        spec.decisions && String(spec.decisions.length),
      ],
      [
        spec.minimap,
        'minimap',
        chrome.minimap,
        spec.minimap &&
          `${done}/${spec.minimap.length} ${SpecSections.stateWord({ chrome, state: 'done' })}`,
      ],
      [spec.flow, 'flow', chrome.flow],
      ...(spec.sections ?? []).map((part, index): [unknown, string, string] => {
        return [part, `note-${index + 1}`, part.title];
      }),
      [spec.architecture, 'architecture', chrome.architecture],
      [spec.compare, 'compare', chrome.compareView],
      [spec.sequence, 'sequence', chrome.sequence],
      [spec.lifecycle, 'lifecycle', chrome.lifecycle],
      [spec.tree, 'tree', chrome.tree],
      [spec.comparison, 'comparison', chrome.comparison],
      [spec.ideaMap, 'idea-map', chrome.ideaMap],
      [spec.explainer, 'explainer', chrome.explainer],
      [spec.timeline, 'timeline', chrome.timeline],
      [spec.findings, 'findings', chrome.findings],
      [spec.grades, 'grades', chrome.grades],
      [spec.metrics, 'metrics', chrome.metrics],
      [spec.beforeAfter, 'before-after', `${chrome.before} / ${chrome.after}`],
      [spec.decisionRecord, 'decision-record', chrome.decisionRecord],
      [spec.evidence, 'evidence', chrome.evidence, spec.evidence && String(spec.evidence.length)],
      [spec.risks, 'risks', chrome.risks, spec.risks && String(spec.risks.length)],
      [spec.log, 'log', chrome.log],
      [spec.terms, 'terms', chrome.terms],
      [SourceRefs.entries({ spec, chrome }).length > 0, 'sources', chrome.sources],
      [spec.links, 'links', chrome.links],
    ];

    return parts
      .filter(([exists]) => {
        return exists !== undefined && exists !== false;
      })
      .map(([, id, title, count]) => {
        return count === undefined ? { id, title } : { id, title, count };
      });
  }

  /**
   * The flow: the figure in a light window, its phone list, the legend, then the steps to press and the line that says
   * what is picked. Without script the steps are a plain list with their text. A flow of one step or none has no legend,
   * no hint and no Run button: there is nothing to choose.
   */
  static flow(opts: { ctx: ISectionContext }): string {
    const { flow } = opts.ctx.spec;
    const { chrome } = opts.ctx;

    if (flow === undefined) {
      return '';
    }

    const width = FigureLayout.widthOf({ nodes: flow.nodes, edges: flow.edges });
    const kinds = [
      ...new Set(
        flow.nodes.map((node) => {
          return node.type ?? 'step';
        }),
      ),
    ];
    const variants = [
      ...new Set(
        flow.edges.map((edge) => {
          return edge.variant ?? 'main';
        }),
      ),
    ];
    const states = [
      ...new Set(
        flow.nodes.flatMap((node) => {
          return node.state === undefined ? [] : [node.state];
        }),
      ),
    ];
    const steps = flow.steps;
    const plain = steps.length <= 1;
    const legend = plain
      ? []
      : [
          ...states.map((state) => {
            return `<li>${SpecSections.chip({ chrome, state })}</li>`;
          }),
          ...(kinds.length > 1
            ? kinds.map((kind) => {
                return `<li>${FigureLayout.escapeText({ value: Labels.wordOf({ words: chrome.nodeKinds, key: kind }) ?? kind })}</li>`;
              })
            : []),
          ...(variants.length > 1
            ? variants.map((variant) => {
                return `<li>${variantSwatch({ variant })}<span>${FigureLayout.escapeText({ value: Labels.wordOf({ words: chrome.edgeVariants, key: variant }) ?? variant })}</span></li>`;
              })
            : []),
        ];
    const play =
      flow.edges.length > 0 && !plain
        ? `<button class="btn" id="play" type="button" aria-pressed="false" data-play="${FigureLayout.escapeText({ value: chrome.play })}" data-pause="${FigureLayout.escapeText({ value: chrome.pause })}">${FigureLayout.escapeText({ value: chrome.play })}</button>`
        : '';
    const all =
      steps.length > 0
        ? `<button class="btn" id="all" type="button" hidden>${FigureLayout.escapeText({ value: chrome.allSteps })}</button>`
        : '';

    opts.ctx.fits.add(`${width}:0:${WIN_FRAME}`);

    // A box that has a source says it in its detail line: on hover, and in the phone list.
    const shown = {
      ...flow,
      nodes: flow.nodes.map((node) => {
        return node.source === undefined
          ? node
          : {
              ...node,
              detail: SourceRefs.withSource({
                text: node.detail ?? node.sublabel,
                source: node.source,
              }),
            };
      }),
    };
    // The script reads the step's note whole: its source goes after it there, and in the markup it is its own element.
    const stepsJSON = steps.map((step) => {
      return step.source === undefined
        ? step
        : {
            title: step.title,
            note: SourceRefs.withSource({ text: step.note, source: step.source }),
            nodes: step.nodes,
            edges: step.edges,
          };
    });

    // The figure, its phone list, the legend, then the steps: a sibling order the page CSS relies on to swap the figure for the list.
    return `<figure class="figure win"><div class="fig ${FigureLayout.fitName({ key: `${width}:0:${WIN_FRAME}` })}">${FigureLayout.render({ flow: shown })}</div>${FigureLayout.renderPathList({ flow: shown })}${
      legend.length === 0 ? '' : `<ul class="legend">${legend.join('')}</ul>`
    }${
      steps.length > 0
        ? `<ol class="steps">${steps
            .map((step, index) => {
              return `<li><button type="button" aria-pressed="false"><b>${FigureLayout.escapeText({ value: step.title })}</b><span>${index + 1} / ${steps.length}</span></button><p class="explain">${FigureLayout.escapeText({ value: step.note })}${step.source === undefined ? '' : ` ${SourceRefs.html({ source: step.source })}`}</p></li>`;
            })
            .join('')}</ol>`
        : ''
    }<div class="say js-only"><p id="say" aria-live="polite">${plain ? '' : FigureLayout.escapeText({ value: chrome.detailHint })}</p><div class="ctl">${play}${all}</div></div>${
      steps.length > 0
        ? `<script type="application/json" id="steps">${jsonForScript({ value: stepsJSON })}</script>`
        : ''
    }</figure>`;
  }

  static architecture(opts: { ctx: ISectionContext }): string {
    const { architecture } = opts.ctx.spec;

    if (architecture === undefined) {
      return '';
    }

    return SpecSections.section({
      id: 'architecture',
      isWide: true,
      title: opts.ctx.chrome.architecture,
      body: SpecSections.figure({
        ctx: opts.ctx,
        drawing: SpecArchitecture.render({ architecture, chrome: opts.ctx.chrome }),
      }),
    });
  }

  static comparison(opts: { ctx: ISectionContext }): string {
    const { comparison } = opts.ctx.spec;
    const { chrome } = opts.ctx;

    if (comparison === undefined) {
      return '';
    }

    const totals = comparison.options.map((option) => {
      return option.scores.reduce((sum, score) => {
        return sum + score;
      }, 0);
    });
    const marked = comparison.options.findIndex((option) => {
      return option.recommended === true;
    });
    const best = marked === -1 ? totals.indexOf(Math.max(...totals)) : marked;
    const max = comparison.criteria.length * 5;
    const { spans } = opts.ctx;
    // Every card spans the same rows of the grid: the badge slot (only when some option is recommended), the total, the
    // title, the line (only when some option has one), each criterion, then the most pros and the most cons of any option.
    const hasBadge = comparison.options.some((option) => {
      return option.recommended === true;
    });
    const hasLine = comparison.options.some((option) => {
      return option.line !== undefined;
    });
    const mostPros = Math.max(
      0,
      ...comparison.options.map((option) => {
        return (option.pros ?? []).length;
      }),
    );
    const mostCons = Math.max(
      0,
      ...comparison.options.map((option) => {
        return (option.cons ?? []).length;
      }),
    );
    const rows =
      (hasBadge ? 1 : 0) + 2 + (hasLine ? 1 : 0) + comparison.criteria.length + mostPros + mostCons;

    const proRow = (row: { icon: string; word: string; text: string; kind: string }): string => {
      return `<li class="${row.kind}">${IconSet.iconSvg({ name: row.icon, size: 16 })}<span><span class="vh">${FigureLayout.escapeText({ value: row.word })}: </span>${FigureLayout.escapeText({ value: row.text })}</span></li>`;
    };

    const cards = comparison.options
      .map((option, index) => {
        return `<article class="opt${option.recommended === true ? ' rec' : ''} ${GridSpans.classOf({ count: rows, spans })}">${hasBadge ? `<span class="tag-slot">${option.recommended === true ? `<span class="tag">${FigureLayout.escapeText({ value: chrome.recommended })}</span>` : ''}</span>` : ''}<p class="tot">${totals[index]}<small> ${FigureLayout.escapeText({ value: chrome.outOf })} ${max}</small></p><h3>${FigureLayout.escapeText({ value: option.name })}</h3>${hasLine ? `<p class="ln">${option.line === undefined ? '' : FigureLayout.escapeText({ value: option.line })}</p>` : ''}<div class="crit ${GridSpans.classOf({ count: comparison.criteria.length, spans })}">${comparison.criteria
          .map((criterion, i) => {
            return `<div><span>${FigureLayout.escapeText({ value: criterion })}</span>${dots({ score: option.scores[i] ?? 0 })}</div>`;
          })
          .join('')}</div>${
          mostPros === 0
            ? ''
            : `<ul class="pc proslist ${GridSpans.classOf({ count: mostPros, spans })}">${(
                option.pros ?? []
              )
                .map((pro) => {
                  return proRow({ icon: 'plus', word: chrome.pros, text: pro, kind: 'p' });
                })
                .join('')}</ul>`
        }${
          mostCons === 0
            ? ''
            : `<ul class="pc conslist ${GridSpans.classOf({ count: mostCons, spans })}">${(
                option.cons ?? []
              )
                .map((con) => {
                  return proRow({ icon: 'minus', word: chrome.cons, text: con, kind: 'c' });
                })
                .join('')}</ul>`
        }</article>`;
      })
      .join('');

    return SpecSections.section({
      id: 'comparison',
      title: chrome.comparison,
      body: `<div class="ranks"><p class="lab">${FigureLayout.escapeText({ value: chrome.total })}, ${FigureLayout.escapeText({ value: chrome.outOf })} ${max}</p>${SpecCharts.renderTotals(
        {
          names: comparison.options.map((option) => {
            return option.name;
          }),
          totals,
          best,
          max,
          chrome,
        },
      )}</div><div class="opts n${comparison.options.length}">${cards}</div>${comparison.note === undefined ? '' : `<p class="note">${IconSet.iconSvg({ name: 'info', size: 16 })} ${FigureLayout.escapeText({ value: comparison.note })}</p>`}`,
    });
  }

  static ideaMap(opts: { ctx: ISectionContext }): string {
    const { ideaMap } = opts.ctx.spec;

    return ideaMap === undefined
      ? ''
      : SpecSections.section({
          id: 'idea-map',
          title: opts.ctx.chrome.ideaMap,
          body: SpecDiagrams.renderIdeaMap({ map: ideaMap, spans: opts.ctx.spans }),
        });
  }

  static explainer(opts: { ctx: ISectionContext }): string {
    const { explainer } = opts.ctx.spec;

    if (explainer === undefined) {
      return '';
    }

    return SpecSections.section({
      id: 'explainer',
      title: opts.ctx.chrome.explainer,
      body: `<ol class="ex">${explainer.steps
        .map((step, index) => {
          return `<li class="estep"><span class="no">${index + 1}</span><div class="sb"><h3>${FigureLayout.escapeText({ value: step.title })}</h3><p>${FigureLayout.escapeText({ value: step.text })}</p></div>${step.diagram === undefined ? '' : `<div class="dg">${SpecSections.figure({ ctx: opts.ctx, drawing: SpecDiagrams.render({ diagram: step.diagram }), inset: EXPLAINER_INSET })}</div>`}</li>`;
        })
        .join('')}</ol>`,
    });
  }

  static timeline(opts: { ctx: ISectionContext }): string {
    const { timeline } = opts.ctx.spec;
    const { chrome } = opts.ctx;

    if (timeline === undefined) {
      return '';
    }

    return SpecSections.section({
      id: 'timeline',
      title: chrome.timeline,
      body: `<ol class="tl">${timeline.items
        .map((item) => {
          return `<li class="c-${item.state === undefined ? 'mut' : NodeStates.toneOf(item.state)}"><span class="dot">${item.state === undefined ? '' : SpecCharts.stateIcon({ state: item.state, size: 18 })}</span><time>${FigureLayout.escapeText({ value: item.date })}</time><h3>${FigureLayout.escapeText({ value: item.title })}</h3>${item.state === undefined ? '' : `<span class="vh">${FigureLayout.escapeText({ value: SpecSections.stateWord({ chrome, state: item.state }) })}</span>`}${item.text === undefined ? '' : `<p>${FigureLayout.escapeText({ value: item.text })}</p>`}</li>`;
        })
        .join('')}</ol>`,
    });
  }

  static beforeAfter(opts: { ctx: ISectionContext }): string {
    const { beforeAfter } = opts.ctx.spec;
    const { chrome } = opts.ctx;

    if (beforeAfter === undefined) {
      return '';
    }

    const side = (given: {
      title: string;
      items: { text: string; change?: string }[];
      kind: TChangeKind;
    }): string => {
      return `<section class="ba"><h3>${FigureLayout.escapeText({ value: given.title })}</h3><ul>${given.items
        .map((item) => {
          return item.change === given.kind
            ? `<li class="${given.kind === ChangeKinds.ADDED ? 'add' : 'del'}">${IconSet.iconSvg({ name: given.kind === ChangeKinds.ADDED ? 'plus' : 'minus', size: 16 })}<span><b class="wd">${FigureLayout.escapeText({ value: given.kind === ChangeKinds.ADDED ? chrome.added : chrome.removed })}</b><span class="tx">${FigureLayout.escapeText({ value: item.text })}</span></span></li>`
            : `<li class="same">${IconSet.iconSvg({ name: 'minus', size: 16 })}<span>${FigureLayout.escapeText({ value: item.text })}</span></li>`;
        })
        .join('')}</ul></section>`;
    };

    return SpecSections.section({
      id: 'before-after',
      title: `${chrome.before} / ${chrome.after}`,
      body: `<div class="diff">${side({ ...beforeAfter.before, kind: ChangeKinds.REMOVED })}${side({ ...beforeAfter.after, kind: ChangeKinds.ADDED })}</div>`,
    });
  }

  static decisionRecord(opts: { ctx: ISectionContext }): string {
    const { decisionRecord } = opts.ctx.spec;
    const { chrome } = opts.ctx;

    if (decisionRecord === undefined) {
      return '';
    }

    // Every option spans the same rows: the badge slot (when one is chosen), the title and the summary.
    const hasChosen = decisionRecord.options.some((option) => {
      return option.chosen === true;
    });
    const recordRows = (hasChosen ? 1 : 0) + 2;

    return SpecSections.section({
      id: 'decision-record',
      title: chrome.decisionRecord,
      body: `<div class="dr"><div><h3 class="dh">${FigureLayout.escapeText({ value: chrome.context })}</h3><p class="ctx">${FigureLayout.escapeText({ value: decisionRecord.context })}</p></div><div><h3 class="dh">${FigureLayout.escapeText({ value: chrome.optionsConsidered })}</h3><div class="opts n${decisionRecord.options.length}">${decisionRecord.options
        .map((option) => {
          return `<article class="opt${option.chosen === true ? ' rec' : ''} ${GridSpans.classOf({ count: recordRows, spans: opts.ctx.spans })}">${hasChosen ? `<span class="tag-slot">${option.chosen === true ? `<span class="tag">${FigureLayout.escapeText({ value: chrome.chosen })}</span>` : ''}</span>` : ''}<h3>${FigureLayout.escapeText({ value: option.name })}</h3><p class="ln">${FigureLayout.escapeText({ value: option.summary })}</p></article>`;
        })
        .join(
          '',
        )}</div></div><blockquote class="pull">${IconSet.iconSvg({ name: 'quote', size: 24 })}<h3 class="dh">${FigureLayout.escapeText({ value: chrome.decision })}</h3><p class="big">${FigureLayout.escapeText({ value: decisionRecord.decision })}</p></blockquote><div><h3 class="dh">${FigureLayout.escapeText({ value: chrome.consequences })}</h3><ul class="cons">${decisionRecord.consequences
        .map((consequence) => {
          return `<li>${IconSet.iconSvg({ name: 'check', size: 18 })}<span>${FigureLayout.escapeText({ value: consequence })}</span></li>`;
        })
        .join('')}</ul></div></div>`,
    });
  }

  /** A decision: a numbered card, the question, its options stacked with the recommended one tagged, the reason, the detail. */
  static decisions(opts: { ctx: ISectionContext }): string {
    const { decisions } = opts.ctx.spec;
    const { chrome } = opts.ctx;

    if (decisions === undefined) {
      return '';
    }

    return SpecSections.section({
      id: 'decisions',
      title: chrome.decisions,
      body: `<ol class="decs">${decisions
        .map((item) => {
          return `<li class="dec"><h3>${FigureLayout.escapeText({ value: item.question })}</h3><ul class="dopts">${item.options
            .map((option) => {
              return `<li class="dopt${option.recommended === true ? ' rec' : ''}"><b>${FigureLayout.escapeText({ value: option.label })}${option.recommended === true ? `<span class="tag">${FigureLayout.escapeText({ value: chrome.recommended })}</span>` : ''}</b><span>${FigureLayout.escapeText({ value: option.effect })}</span></li>`;
            })
            .join(
              '',
            )}</ul><p class="why"><b>${FigureLayout.escapeText({ value: chrome.why })}:</b> ${FigureLayout.escapeText({ value: item.why })}</p>${item.detail === undefined ? '' : `<p class="dt">${FigureLayout.escapeText({ value: item.detail })}</p>`}</li>`;
        })
        .join('')}</ol>`,
    });
  }

  /** The steps of the plan as one list of rows: an icon, the name, the note; done rows muted, the next one tinted, one key. */
  static steps(opts: { ctx: ISectionContext }): string {
    const { minimap } = opts.ctx.spec;
    const { chrome } = opts.ctx;

    if (minimap === undefined) {
      return '';
    }

    const next = minimap.findIndex((row) => {
      return row.status !== 'done' && row.status !== 'dropped';
    });
    // A step not yet started is its plain number; only the other states take an icon, and the key names those.
    const used = [
      ...new Set(
        minimap.map((row) => {
          return row.status;
        }),
      ),
    ].filter((state) => {
      return state !== 'not started';
    });

    return SpecSections.section({
      id: 'minimap',
      title: chrome.minimap,
      body: `<ol class="rows">${minimap
        .map((row, index) => {
          return `<li class="srow c-${NodeStates.toneOf(row.status)}${row.status === 'done' ? ' done' : ''}${index === next ? ' next' : ''}">${row.status === 'not started' ? `<span class="no" aria-hidden="true">${index + 1}</span>` : SpecCharts.stateIcon({ state: row.status, size: 18 })}<b>${FigureLayout.escapeText({ value: row.task })}</b><span class="vh">${FigureLayout.escapeText({ value: SpecSections.stateWord({ chrome, state: row.status }) })}</span>${row.note === undefined ? '' : `<span class="nt">${FigureLayout.escapeText({ value: row.note })}</span>`}</li>`;
        })
        .join('')}</ol>${
        used.length === 0
          ? ''
          : `<p class="key">${used
              .map((state) => {
                return SpecSections.chip({ chrome, state });
              })
              .join('')}</p>`
      }`,
    });
  }

  /** A part of the page: its title, then its body, each part a slide of its own. */
  /** A part of the page. A part that holds a figure is wide (`isWide`): its figure may be wider than the text, which stays at the text measure. */
  static section(opts: { id: string; title: string; body: string; isWide?: boolean }): string {
    return `<section class="part" id="${opts.id}" data-slide><div class="wrap${opts.isWide === true ? ' fw' : ''}"><h2 class="sh">${FigureLayout.escapeText({ value: opts.title })}</h2>${opts.body}</div></section>`;
  }

  /** A drawing in a light window; below the width where its text would pass 12 px the list takes its place. */
  static figure(opts: { ctx: ISectionContext; drawing: IDrawing; inset?: number }): string {
    const width = Math.round(opts.drawing.width);
    const inset = opts.inset ?? 0;
    const key = `${width}:${inset}:${WIN_FRAME}`;

    opts.ctx.fits.add(key);

    return `<div class="win"><div class="fig ${FigureLayout.fitName({ key })}">${opts.drawing.svg}</div>${opts.drawing.fallback}</div>`;
  }
}
