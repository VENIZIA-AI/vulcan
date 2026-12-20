---
title: "Writing async code"
description: >-
  Writing async code with before and after examples: Promise.all, a cap, a time limit, a hook with an AbortController
packs: [venizia]
rules: [V-C00-001, V-C00-002, V-C00-003]
---

# Writing async code

**Contents**: [Independent work](#independent-work-promiseall) · [At most N at once](#at-most-n-at-once-executionwithlimit) · [A time limit](#a-time-limit-executionwithtimeout) · [Wait](#wait-executionsleep) · [Background work](#background-work-executionfireandforget) · [A hook](#a-hook-then-catch-and-an-abortcontroller)

Read this with the rules V-C00-001, V-C00-002 and V-C00-003. Every example follows the house rules: arrows
return in a block, functions take an options object, blocks nest at most 3 deep, and no loop head
holds a call. Code is `async` and `await` by default.

## Independent work: `Promise.all`

```ts
// before: the second call waits for the first for no reason
const pageOf = async (opts: { id: string }): Promise<IPage> => {
  const user = await findUser(opts);
  const orders = await findOrders(opts);

  return { user, orders };
};

// after
const pageOf = async (opts: { id: string }): Promise<IPage> => {
  const [user, orders] = await Promise.all([findUser(opts), findOrders(opts)]);

  return { user, orders };
};
```

A loop that awaits independent calls is the same mistake: build the calls and `Promise.all` them, or
use `Execution.withLimit` when they need a cap. A loop whose steps must run in order keeps its
`await`.

## At most N at once: `Execution.withLimit`

`tasks` are functions that start the work; `limit` is a positive integer. The results come back in
task order. Import `Execution` from `@venizia/ignis-helpers/core`, safe in a browser.

```ts
import { Execution } from '@venizia/ignis-helpers/core';

// right: at most 4 at once
const pagesOf = async (opts: { ids: string[] }): Promise<IPage[]> => {
  const tasks = opts.ids.map((id) => {
    return () => {
      return fetchPage({ id });
    };
  });

  return Execution.withLimit({ tasks, limit: 4 });
};
```

## A time limit: `Execution.withTimeout`

It rejects with an `ApplicationError` of status 504 after `timeout`; the call itself keeps running,
a promise cannot be cancelled. `message?` sets the error text. `timeout` is an `IDuration`,
`{ value, unit }` with `DurationUnits` from `@venizia/ignis-helpers/common`, the same shape as your own
options (V-C09-005).

```ts
import { DurationUnits } from '@venizia/ignis-helpers/common';
import { Execution } from '@venizia/ignis-helpers/core';

// before: a hand-made race, its timer stays when the call wins
const userOf = (opts: { id: string }): Promise<IUser> => {
  return Promise.race([
    fetchUser(opts),
    new Promise<never>((_, reject) => {
      setTimeout(() => {
        reject(new Error('timeout'));
      }, 5_000);
    }),
  ]);
};

// after
const userOf = (opts: { id: string }): Promise<IUser> => {
  return Execution.withTimeout({
    call: () => {
      return fetchUser(opts);
    },
    timeout: { value: 5, unit: DurationUnits.SECOND },
  });
};
```

## Wait: `Execution.sleep`

```ts
import { DurationUnits } from '@venizia/ignis-helpers/common';
import { Execution } from '@venizia/ignis-helpers/core';

// right
const jobStateOf = async (opts: { id: string }): Promise<string> => {
  await Execution.sleep({ duration: { value: 200, unit: DurationUnits.MILLISECOND } });

  const job = await findJob(opts);

  return job?.state ?? 'unknown';
};
```

## Background work: `Execution.fireAndForget`

A rejection is logged under `scope`; nothing awaits it. `logger?` picks the logger.

```ts
import { Execution } from '@venizia/ignis-helpers/core';

// before (review): a failure is an unhandled rejection
const record = (opts: { event: IEvent }): void => {
  audit.write(opts);
};

// after
const record = (opts: { event: IEvent }): void => {
  Execution.fireAndForget({ scope: 'Audit', execution: audit.write(opts) });
};
```

## A hook: `.then`, `.catch` and an AbortController

A hook callback has no `async` and no `await`: it starts the call and chains `.then` and `.catch`.

```tsx
// right
useEffect(() => {
  const controller = new AbortController();

  loadUser({ id, signal: controller.signal })
    .then((user) => {
      return setUser(user);
    })
    .catch((error: unknown) => {
      if (!controller.signal.aborted) {
        setFailure(error);
      }
    });

  return () => {
    return controller.abort();
  };
}, [id]);
```

Two or more dependent steps, or a `try`/`finally`, go in a plain `async` function declared outside the
hook; the hook calls it with `.then` and `.catch` and passes the signal.

```tsx
// right
const profileOf = async (opts: { id: string; signal: AbortSignal }): Promise<IProfile> => {
  const user = await loadUser(opts);
  const team = await loadTeam({ id: user.teamId, signal: opts.signal });

  return { user, team };
};

useEffect(() => {
  const controller = new AbortController();

  profileOf({ id, signal: controller.signal })
    .then((profile) => {
      return setProfile(profile);
    })
    .catch((error: unknown) => {
      if (!controller.signal.aborted) {
        setFailure(error);
      }
    });

  return () => {
    return controller.abort();
  };
}, [id]);
```
