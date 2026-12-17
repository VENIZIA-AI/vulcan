import { EdgeSides } from './compare-schema.ts';
import type { TCompare } from './compare-schema.ts';
import { ChangeKinds } from './constants.ts';
import type { TChrome } from './constants.ts';
import type { IDrawing } from './diagrams.ts';
import { FigureLayout } from './layout.ts';
import { SpecSections } from './sections.ts';
import type { ISectionContext } from './common/index.ts';
import { SourceRefs } from './sources.ts';

type TCompareEdge = TCompare['edges'][number];

/** The compare view: two versions of one mechanism as one figure, the arrows that differ drawn and worded apart. */
export class CompareView {
  /** The side an edge belongs to; absent means both. */
  private static sideOf(opts: { edge: TCompareEdge }): string {
    return opts.edge.in ?? EdgeSides.BOTH;
  }

  /** The class an arrow is drawn with: heavy for what only the second has, dotted for what only the first has. */
  private static variantOf(opts: { edge: TCompareEdge }): string | undefined {
    const side = CompareView.sideOf(opts);

    return side === EdgeSides.B
      ? ChangeKinds.ADDED
      : side === EdgeSides.A
        ? ChangeKinds.REMOVED
        : undefined;
  }

  /** The words that tell a changed arrow from a shared one: a sign and who has it alone. Never colour alone. */
  private static wordOf(opts: { compare: TCompare; chrome: TChrome; side: string }): string {
    const { compare, chrome, side } = opts;

    return side === EdgeSides.B
      ? `+ ${chrome.onlyHere} ${compare.b}`
      : `- ${chrome.onlyHere} ${compare.a}`;
  }

  /** A short line of an arrow in the figure: the sign and the verb, so the line style is never the only sign. */
  private static signedLabel(opts: { edge: TCompareEdge }): string {
    const variant = CompareView.variantOf(opts);

    return variant === ChangeKinds.ADDED
      ? `+ ${opts.edge.label}`
      : variant === ChangeKinds.REMOVED
        ? `- ${opts.edge.label}`
        : opts.edge.label;
  }

  /** A line sample of one kind of arrow, drawn by the same rules as the arrows of the figure. */
  private static swatch(opts: { variant: string }): string {
    return `<svg class="lg" viewBox="0 0 44 12" aria-hidden="true"><g class="edge ${opts.variant}"><path d="M0 6H44"/></g></svg>`;
  }

  /** The compare view as a flow: the same boxes, and every arrow with its sign. */
  private static flowOf(opts: {
    compare: TCompare;
  }): Parameters<typeof FigureLayout.render>[0]['flow'] {
    const { compare } = opts;

    return {
      nodes: compare.nodes,
      edges: compare.edges.map((edge) => {
        return {
          from: edge.from,
          to: edge.to,
          label: CompareView.signedLabel({ edge }),
          ...(CompareView.variantOf({ edge }) === undefined
            ? {}
            : { variant: CompareView.variantOf({ edge }) }),
        };
      }),
      steps: [],
    };
  }

  /** The figure: the flow's own grid drawing with the added and removed arrows as their own classes. */
  private static svgOf(opts: { compare: TCompare; chrome: TChrome }): string {
    const { compare, chrome } = opts;
    const svg = FigureLayout.render({ flow: CompareView.flowOf({ compare }) });
    // A function as the replacement: a string would read `$&`, `$'` and `` $` `` in the spec's text as patterns.
    let named = svg.replace('aria-label="flow"', () => {
      return `aria-label="${FigureLayout.escapeText({ value: chrome.compareView })}"`;
    });

    // A changed arrow says its words when it is hovered or read by a screen reader, with the verb after them.
    for (const edge of compare.edges) {
      const side = CompareView.sideOf({ edge });

      if (side !== EdgeSides.BOTH) {
        const name = FigureLayout.escapeText({ value: `${edge.from}>${edge.to}` });
        const word = FigureLayout.escapeText({
          value: `${CompareView.wordOf({ compare, chrome, side })}: ${edge.label}`,
        });

        named = named.replace(
          `data-edge="${name}"><title>${FigureLayout.escapeText({ value: CompareView.signedLabel({ edge }) })}</title>`,
          () => {
            return `data-edge="${name}"><title>${word}</title>`;
          },
        );
      }
    }

    // The page script highlights and describes the flow's boxes by these names: the compare view is its own thing.
    return named
      .replaceAll(' data-node="', ' data-cn="')
      .replaceAll(' data-edge="', ' data-ce="')
      .replace(/ data-detail="[^"]*"/g, '');
  }

  /** What replaces the figure on a phone: the arrows in three groups, then the boxes that have more to say. */
  private static listOf(opts: { compare: TCompare; chrome: TChrome }): string {
    const { compare, chrome } = opts;
    const names = new Map(
      compare.nodes.map((node) => {
        return [node.id, node.label];
      }),
    );

    const nameOf = (id: string): string => {
      return FigureLayout.escapeText({ value: names.get(id) ?? id });
    };

    const groups: { side: string; head: string; cls: string }[] = [
      { side: EdgeSides.BOTH, head: chrome.inBoth, cls: 'same' },
      {
        side: EdgeSides.B,
        head: CompareView.wordOf({ compare, chrome, side: EdgeSides.B }),
        cls: ChangeKinds.ADDED,
      },
      {
        side: EdgeSides.A,
        head: CompareView.wordOf({ compare, chrome, side: EdgeSides.A }),
        cls: ChangeKinds.REMOVED,
      },
    ];
    const lists = groups
      .map((group) => {
        const edges = compare.edges.filter((edge) => {
          return CompareView.sideOf({ edge }) === group.side;
        });

        return edges.length === 0
          ? ''
          : `<p class="cg ${group.cls}">${FigureLayout.escapeText({ value: group.head })}</p><ol>${edges
              .map((edge) => {
                return `<li><b>${nameOf(edge.from)}</b><span class="verb ${group.cls}">${FigureLayout.escapeText({ value: edge.label })}</span><b>${nameOf(edge.to)}</b></li>`;
              })
              .join('')}</ol>`;
      })
      .join('');
    const details = compare.nodes
      .filter((node) => {
        return node.sublabel !== undefined || node.source !== undefined;
      })
      .map((node) => {
        return `<li><b>${FigureLayout.escapeText({ value: node.label })}</b>${node.sublabel === undefined ? '' : FigureLayout.escapeText({ value: node.sublabel })}${node.source === undefined ? '' : SourceRefs.html({ source: node.source })}</li>`;
      })
      .join('');

    return `<div class="path cmp">${lists}</div>${details === '' ? '' : `<ul class="path-detail">${details}</ul>`}`;
  }

  /** The drawing, the width it needs, and what stands in for it: a key on wide screens, the grouped list on a phone. */
  static drawing(opts: { compare: TCompare; chrome: TChrome }): IDrawing {
    const { compare, chrome } = opts;
    const key = [
      { variant: 'main', word: chrome.inBoth },
      {
        variant: ChangeKinds.ADDED,
        word: CompareView.wordOf({ compare, chrome, side: EdgeSides.B }),
      },
      {
        variant: ChangeKinds.REMOVED,
        word: CompareView.wordOf({ compare, chrome, side: EdgeSides.A }),
      },
    ]
      .map((item) => {
        return `<li>${CompareView.swatch({ variant: item.variant })}<span>${FigureLayout.escapeText({ value: item.word })}</span></li>`;
      })
      .join('');

    return {
      svg: CompareView.svgOf(opts),
      width: FigureLayout.widthOf(CompareView.flowOf({ compare })),
      fallback: `<ul class="legend cmp-key">${key}</ul>${CompareView.listOf(opts)}`,
    };
  }

  /** The `compare` part of the page, after the flow and the architecture. */
  static section(opts: { ctx: ISectionContext }): string {
    const { compare } = opts.ctx.spec;
    const { chrome } = opts.ctx;

    if (compare === undefined) {
      return '';
    }

    const count = (side: string): number => {
      return compare.edges.filter((edge) => {
        return CompareView.sideOf({ edge }) === side;
      }).length;
    };

    const caption =
      compare.caption ??
      `${CompareView.wordOf({ compare, chrome, side: EdgeSides.B })} (${count(EdgeSides.B)}), ${CompareView.wordOf({ compare, chrome, side: EdgeSides.A })} (${count(EdgeSides.A)})`;

    return SpecSections.section({
      id: 'compare',
      isWide: true,
      title: chrome.compareView,
      body: `<figure class="kfig">${SpecSections.figure({ ctx: opts.ctx, drawing: CompareView.drawing({ compare, chrome }) })}<figcaption>${FigureLayout.escapeText({ value: caption })}</figcaption></figure>`,
    });
  }
}
