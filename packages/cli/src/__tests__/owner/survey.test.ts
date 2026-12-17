import { describe, expect, test } from 'bun:test';
import type { TNullable } from '@venizia/vulcan-okf';
import { OwnerSurvey, ProfileSchema } from '../../owner/index.ts';
import type { ISurveyIo } from '../../owner/index.ts';

/** A form io fed from a queue of answers; `undefined` takes the default, `null` cancels. */
const ioWith = (answers: TNullable<string | boolean>[]): { io: ISurveyIo; asked: string[] } => {
  const queue = [...answers];
  const asked: string[] = [];

  return {
    asked,
    io: {
      text: async (opts) => {
        asked.push(opts.message);

        const answer = queue.shift();

        if (answer === null) {
          return null;
        }

        const value = answer === undefined ? opts.defaultValue : String(answer);
        const problem = opts.validate?.(value);

        if (problem !== undefined) {
          throw new Error(`invalid test answer ${JSON.stringify(value)}: ${problem}`);
        }

        return value;
      },
      select: async (opts) => {
        asked.push(opts.message);

        const answer = queue.shift();

        return answer === null ? null : answer === undefined ? opts.initial : String(answer);
      },
      confirm: async (opts) => {
        asked.push(opts.message);

        const answer = queue.shift();

        return answer === null ? null : answer === undefined ? opts.initial : Boolean(answer);
      },
    },
  };
};

describe('OwnerSurvey.systemLanguageOf', () => {
  test.each([
    [{ LANG: 'fr_FR.UTF-8' }, 'fr'],
    [{ LC_ALL: 'pt_BR.UTF-8', LANG: 'en_US.UTF-8' }, 'pt'],
    [{ LANG: 'C' }, 'en'],
    [{ LANG: 'POSIX' }, 'en'],
    [{}, 'en'],
    [{ LANG: 'de' }, 'de'],
  ])('%j gives %s', (env, expected) => {
    expect(OwnerSurvey.systemLanguageOf({ env })).toBe(expected);
  });
});

describe('OwnerSurvey.run', () => {
  test('every answer skipped gives the neutral profile in the machine language', async () => {
    const { io } = ioWith([]);
    const profile = await OwnerSurvey.run({ io, systemLanguage: 'en' });

    expect(profile).toEqual(
      ProfileSchema.parse({
        schemaVersion: 1,
        language: 'en',
        address: { formality: 'neutral' },
        tone: 'neutral',
        reportDetail: 'tables',
        habits: { askBeforeReversible: false, proposeCommits: false },
        labels: {},
      }),
    );
  });

  test('the answers become the profile, free text kept as typed, nothing inferred', async () => {
    const { io } = ioWith([
      'en',
      'Sam',
      'I',
      'informal',
      'friendly',
      'headline',
      true,
      true,
      'Short answers, please.',
      'Early returns.',
    ]);
    const profile = await OwnerSurvey.run({ io, systemLanguage: 'en' });

    expect(profile?.address).toEqual({ you: 'Sam', self: 'I', formality: 'informal' });
    expect(profile?.tone).toBe('friendly');
    expect(profile?.reportDetail).toBe('headline');
    expect(profile?.habits).toEqual({ askBeforeReversible: true, proposeCommits: true });
    expect(profile?.about).toBe('Short answers, please.');
    expect(profile?.codeTaste).toBe('Early returns.');
  });

  test('a language other than English offers the words for reports, and typed words are stored for it', async () => {
    const english = ['Task', 'Status'];

    expect(english).toHaveLength(2);

    const { io, asked } = ioWith([
      'fr',
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      'type',
      'n',
      'Tache',
      'Etat',
      'fait',
      'en cours',
      'en attente',
      'a faire',
      'bloque',
      'abandonne',
      'Bloque :',
      'Decisions a prendre',
      'aucun',
      'Rien a decider.',
      'Je recommande **{x}**.',
    ]);
    const profile = await OwnerSurvey.run({ io, systemLanguage: 'en' });

    expect(
      asked.some((message) => {
        return message.includes('no set ships');
      }),
    ).toBe(true);
    expect(profile?.language).toBe('fr');
    expect(profile?.labels.fr?.status.done).toBe('fait');
    expect(profile?.labels.fr?.labels.recommend).toBe('Je recommande **{x}**.');
    expect(profile?.labels.fr?.minimapColumns).toEqual(['n', 'Tache', 'Etat']);
  });

  test('letting the agent write the words stores no label set; a set already stored is not asked for again', async () => {
    const keep = await OwnerSurvey.run({
      io: ioWith([
        'fr',
        ...Array.from({ length: 9 }, () => {
          return undefined;
        }),
      ]).io,
      systemLanguage: 'en',
    });

    expect(keep?.labels).toEqual({});

    const existing = ProfileSchema.parse({
      schemaVersion: 1,
      language: 'fr',
      labels: {
        fr: {
          minimapColumns: ['n', 't', 'e'],
          status: { done: 'a', doing: 'b', waiting: 'c', todo: 'd', blocked: 'e', dropped: 'f' },
          labels: {
            blocked: 'x',
            decisions: 'y',
            noBlocker: 'z',
            noDecision: 'w',
            recommend: 'v {x}',
          },
        },
      },
    });
    const { io, asked } = ioWith([]);
    const again = await OwnerSurvey.run({ io, existing, systemLanguage: 'en' });

    expect(again?.labels.fr?.labels.blocked).toBe('x');
    expect(
      asked.some((message) => {
        return message.includes('no set ships');
      }),
    ).toBe(false);
  });

  test('run again, the earlier answers are the defaults and the stricter enforce is kept', async () => {
    const existing = ProfileSchema.parse({
      schemaVersion: 1,
      language: 'en',
      address: { you: 'Alex', formality: 'formal' },
      tone: 'terse',
      about: 'Be brief.',
      enforce: 'block',
    });
    const again = await OwnerSurvey.run({ io: ioWith([]).io, existing, systemLanguage: 'fr' });

    expect(again?.address.you).toBe('Alex');
    expect(again?.address.formality).toBe('formal');
    expect(again?.tone).toBe('terse');
    expect(again?.about).toBe('Be brief.');
    expect(again?.enforce).toBe('block');
    expect(again?.language).toBe('en');
  });

  test.each([0, 1, 3, 6, 9])('a cancel at question %d gives nothing', async (position) => {
    const answers: TNullable<string>[] = Array.from({ length: 10 }, () => {
      return undefined;
    });

    answers[position] = null;

    const result = await OwnerSurvey.run({ io: ioWith(answers).io, systemLanguage: 'en' });
    expect(result).toBeNull();
  });
});
