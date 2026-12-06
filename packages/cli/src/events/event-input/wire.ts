const snake = (name: string): string =>
  name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);

/** The record Claude Code sends a hook is snake_case at every depth; the adapter writes camelCase and turns it into that form here. */
export class WireRecord {
  static of(value: unknown): Record<string, unknown> {
    const wired = WireRecord.wire(value);

    return typeof wired === 'object' && wired !== null && !Array.isArray(wired) ? { ...wired } : {};
  }

  private static wire(value: unknown): unknown {
    if (Array.isArray(value)) {
      return value.map((item) => WireRecord.wire(item));
    }

    if (typeof value === 'object' && value !== null) {
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [snake(key), WireRecord.wire(item)]),
      );
    }

    return value;
  }
}
