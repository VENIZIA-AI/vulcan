const snake = (name: string): string => {
  return name.replace(/[A-Z]/g, (letter) => {
    return `_${letter.toLowerCase()}`;
  });
};

/** A hook payload as Claude Code sends it: the test writes camelCase keys, the wire form is snake_case, at every depth. */
export const wire = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map((item) => {
      return wire(item);
    });
  }

  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => {
        return [snake(key), wire(item)];
      }),
    );
  }

  return value;
};
