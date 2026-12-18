import { VulcanError } from './error.ts';

/** The base of a measured quantity: `value` counted in `unit`. Each kind extends it with its own unit type, such as `IDuration`. */
export interface IUnit<TUnitLabel, TUnitValue = number> {
  unit: TUnitLabel;
  value: TUnitValue;
}

/** The values of a const class's static fields: `TConstValue<typeof Colors>` is `'red' | 'blue'`. */
export type TConstValue<TClass> = Extract<TClass[keyof TClass], string | number> & {};

/** A value that may be absent. */
export type TNullable<TValue> = TValue | null | undefined;

/**
 * The base of a const class that validates values: `class Colors extends ConstClass { static readonly RED = 'red'; }`.
 * `values()` is the string statics of the subclass, in declaration order, and `isValid` is the runtime check
 * that `TConstValue<typeof Colors>` is the type of. A class whose statics are numbers does not extend it.
 */
export class ConstClass {
  static readonly #cache = new WeakMap<object, readonly string[]>();

  /** The string statics of the subclass, once each; throws when it has none. */
  static values<T extends typeof ConstClass>(
    this: T,
  ): readonly [TConstValue<T>, ...TConstValue<T>[]] {
    const found = ConstClass.#cache.get(this) ?? [
      ...new Set(
        Object.values(this).filter((value) => {
          return typeof value === 'string';
        }),
      ),
    ];

    if (found.length === 0) {
      throw VulcanError.of({ message: `${this.name} has no values` });
    }

    ConstClass.#cache.set(this, found);

    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- `this` is a subclass, so its string statics are the values of `TConstValue<T>`; the compiler cannot see that
    return found as readonly [TConstValue<T>, ...TConstValue<T>[]];
  }

  /** Whether `value` is one of the string statics of the subclass. */
  static isValid<T extends typeof ConstClass>(this: T, value: unknown): value is TConstValue<T> {
    return (
      typeof value === 'string' &&
      this.values().some((candidate) => {
        return candidate === value;
      })
    );
  }
}
