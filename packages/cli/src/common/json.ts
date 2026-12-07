/** JSON text read without a throw. */
export class JsonValue {
  /** The value of `text`, or undefined when it is not JSON. No dependencies, so guard hooks may import it. */
  static parse(opts: { text: string }): unknown {
    try {
      return JSON.parse(opts.text);
      // eslint-disable-next-line @venizia/no-silent-catch -- the fallback is the answer: undefined says the text was not JSON
    } catch {
      return undefined;
    }
  }

  /** The value under `key` of anything that is an object, else undefined: untrusted JSON is read without a cast. */
  static readProperty(opts: { value: unknown; key: string }): unknown {
    return typeof opts.value === 'object' && opts.value !== null
      ? Reflect.get(opts.value, opts.key)
      : undefined;
  }
}
