import { CompareChecks } from './compare-validate.ts';
import type { ICell } from './compare-validate.ts';
import { KindsValidate } from './kinds-validate.ts';
import type { TVisualizeSpec } from './schema.ts';
import { SourceRefs } from './sources.ts';

/** The flow: ids are unique, every edge and step points at something that exists, a cell holds one box. */
const checkFlow = (opts: { flow: NonNullable<TVisualizeSpec['flow']> }): string[] => {
  const problems: string[] = [];
  const { flow } = opts;

  const ids = new Set<string>();
  const cells = new Map<string, string>();
  const positions = new Map<string, { cell: ICell }>();

  for (const node of flow.nodes) {
    if (ids.has(node.id)) {
      problems.push(`flow.nodes: id '${node.id}' is used twice`);
    }

    ids.add(node.id);

    const cell = `${node.row},${node.col}`;
    const owner = cells.get(cell);

    if (owner !== undefined) {
      problems.push(
        `flow.nodes: '${node.id}' and '${owner}' are both in row ${node.row}, col ${node.col}`,
      );
    }

    cells.set(cell, node.id);
    positions.set(node.id, { cell: { row: node.row, col: node.col } });
  }

  const edges = new Set<string>();

  for (const edge of flow.edges) {
    for (const end of [edge.from, edge.to]) {
      if (!ids.has(end)) {
        problems.push(`flow.edges: '${edge.from}>${edge.to}' names '${end}', which is not a node`);
      }
    }

    if (edge.from === edge.to) {
      problems.push(`flow.edges: '${edge.from}>${edge.to}' loops to itself`);
    }

    const name = `${edge.from}>${edge.to}`;

    if (edges.has(name)) {
      problems.push(`flow.edges: '${name}' is drawn twice`);
    }

    if (edges.has(`${edge.to}>${edge.from}`)) {
      problems.push(
        `flow.edges: '${name}' and '${edge.to}>${edge.from}' run on the same line - draw one arrow, or put the boxes in another place`,
      );
    }

    edges.add(name);

    const from = positions.get(edge.from);
    const to = positions.get(edge.to);

    if (from !== undefined && to !== undefined && edge.from !== edge.to) {
      const blockers = CompareChecks.blockersOf({ from: from.cell, to: to.cell, cells });

      for (const blocker of blockers) {
        problems.push(`flow.edges: '${name}' would be drawn through box '${blocker}' - move a box`);
      }
    }
  }

  const indexedSteps = flow.steps.entries();

  for (const [index, step] of indexedSteps) {
    for (const id of step.nodes) {
      if (!ids.has(id)) {
        problems.push(`flow.steps[${index}]: node '${id}' does not exist`);
      }
    }

    for (const name of step.edges) {
      if (!edges.has(name)) {
        problems.push(`flow.steps[${index}]: edge '${name}' does not exist`);
      }
    }
  }

  return problems;
};

/** Scores match the criteria and at most one option is recommended. */
const checkComparison = (opts: {
  comparison: NonNullable<TVisualizeSpec['comparison']>;
}): string[] => {
  const problems: string[] = [];
  const { comparison } = opts;

  for (const option of comparison.options) {
    if (option.scores.length !== comparison.criteria.length) {
      problems.push(
        `comparison.options: '${option.name}' has ${option.scores.length} scores for ${comparison.criteria.length} criteria`,
      );
    }
  }

  if (
    comparison.options.filter((option) => {
      return option.recommended === true;
    }).length > 1
  ) {
    problems.push('comparison.options: only one option can be recommended');
  }

  return problems;
};

/** Box ids are unique and every link names two boxes that differ. */
const checkArchitecture = (opts: {
  architecture: NonNullable<TVisualizeSpec['architecture']>;
}): string[] => {
  const problems: string[] = [];
  const { architecture } = opts;
  const ids = new Set<string>();

  const boxes = architecture.layers.flatMap((layer) => {
    return layer.boxes;
  });

  for (const box of boxes) {
    if (ids.has(box.id)) {
      problems.push(`architecture: id '${box.id}' is used twice`);
    }

    ids.add(box.id);
  }

  for (const link of architecture.links) {
    for (const end of [link.from, link.to]) {
      if (!ids.has(end)) {
        problems.push(
          `architecture.links: '${link.from}>${link.to}' names '${end}', which is not a box`,
        );
      }
    }

    if (link.from === link.to) {
      problems.push(`architecture.links: '${link.from}>${link.to}' loops to itself`);
    }
  }

  return problems;
};

/** One chart: its data lines up with its labels, groups and columns. */
const checkChart = (opts: {
  chart: NonNullable<NonNullable<TVisualizeSpec['findings']>['charts']>[number];
  index: number;
}): string[] => {
  const problems: string[] = [];
  const { chart, index } = opts;

  if (chart.type === 'bar' && chart.labels.length !== chart.values.length) {
    problems.push(
      `findings.charts[${index}]: ${chart.labels.length} labels for ${chart.values.length} values`,
    );
  }

  if (chart.type === 'line') {
    for (const series of chart.series) {
      if (series.values.length !== chart.labels.length) {
        problems.push(
          `findings.charts[${index}]: series '${series.name}' has ${series.values.length} values for ${chart.labels.length} labels`,
        );
      }
    }
  }

  if (
    chart.type === 'donut' &&
    chart.parts.every((part) => {
      return part.value === 0;
    })
  ) {
    problems.push(`findings.charts[${index}]: every part of the donut is zero`);
  }

  if (
    chart.type === 'line' &&
    chart.emphasis !== undefined &&
    !chart.series.some((series) => {
      return series.name === chart.emphasis;
    })
  ) {
    problems.push(`findings.charts[${index}]: emphasis '${chart.emphasis}' is not a series name`);
  }

  if (chart.type === 'stack') {
    for (const series of chart.series) {
      if (series.values.length !== chart.groups.length) {
        problems.push(
          `findings.charts[${index}]: series '${series.name}' has ${series.values.length} values for ${chart.groups.length} groups`,
        );
      }
    }
  }

  if (chart.type === 'meter') {
    for (const row of chart.rows) {
      if (row.value > row.of * 10) {
        problems.push(`findings.charts[${index}]: '${row.label}' is more than ten times its limit`);
      }
    }
  }

  if (chart.type === 'table') {
    const indexedRows = chart.rows.entries();

    for (const [at, row] of indexedRows) {
      if (row.length !== chart.columns.length) {
        problems.push(
          `findings.charts[${index}]: row ${at + 1} has ${row.length} cells for ${chart.columns.length} columns`,
        );
      }
    }
  }

  return problems;
};

/** The other kinds: scores match the criteria, links point at boxes, chart data lines up with its labels. */
const checkKinds = (opts: { spec: TVisualizeSpec }): string[] => {
  const problems: string[] = [];
  const { comparison, architecture, findings, explainer, decisionRecord, decisions } = opts.spec;

  if (comparison !== undefined) {
    problems.push(...checkComparison({ comparison }));
  }

  const indexedDecisions = (decisions ?? []).entries();

  for (const [index, decision] of indexedDecisions) {
    if (
      decision.options.filter((option) => {
        return option.recommended === true;
      }).length !== 1
    ) {
      problems.push(`decisions[${index}]: exactly one option is recommended`);
    }
  }

  if (architecture !== undefined) {
    problems.push(...checkArchitecture({ architecture }));
  }

  const indexedCharts = (findings?.charts ?? []).entries();

  for (const [index, chart] of indexedCharts) {
    problems.push(...checkChart({ chart, index }));
  }

  const indexedSteps = (explainer?.steps ?? []).entries();

  for (const [index, step] of indexedSteps) {
    const { diagram } = step;

    if (
      diagram?.type === 'row' &&
      diagram.arrows !== undefined &&
      diagram.arrows.length !== diagram.nodes.length - 1
    ) {
      problems.push(
        `explainer.steps[${index}]: a row of ${diagram.nodes.length} boxes takes ${diagram.nodes.length - 1} arrow labels`,
      );
    }
  }

  if (
    decisionRecord !== undefined &&
    decisionRecord.options.filter((option) => {
      return option.chosen === true;
    }).length > 1
  ) {
    problems.push('decisionRecord.options: only one option can be chosen');
  }

  return problems;
};

export class SpecValidation {
  /** What a schema cannot say, for every kind on the page. */
  static check(opts: { spec: TVisualizeSpec }): string[] {
    return [
      ...(opts.spec.flow === undefined ? [] : checkFlow({ flow: opts.spec.flow })),
      ...checkKinds({ spec: opts.spec }),
      ...KindsValidate.checkNew({ spec: opts.spec }),
      ...CompareChecks.check({ spec: opts.spec }),
      ...SourceRefs.check({ spec: opts.spec }),
    ];
  }
}
