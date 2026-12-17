---
title: "Writing Promise code"
description: >-
  How to write Promise code in a venizia project: pass the promise through, chain a tail, run
  independent work together, cap concurrency, set a time limit, fire and forget, a hook with an
  AbortController, and when await is right
packs: [venizia]
rules: [V-C-56, V-C-57, V-C-58, V-C-59]
---

# Writing Promise code

**Contents**: [Pass the promise through](#pass-the-promise-through) · [A tail then](#a-tail-then) · [Promise.all](#independent-work-promiseall) · [withLimit](#at-most-n-at-once-executionwithlimit) · [withTimeout](#a-time-limit-executionwithtimeout) · [sleep](#wait-executionsleep) · [fireAndForget](#background-work-executionfireandforget) · [A hook](#a-hook-then-catch-and-an-abortcontroller) · [When await is right](#when-await-is-right)

Read this with the rules V-C-56 to V-C-59. Every example follows the house rules: arrows return in a
block, functions take an options object, blocks nest at most 3 deep, and no loop head holds a call.

## Pass the promise through

A function that ends in one promise returns it.

```ts
// before
const findUser = async (opts: { id: string }): Promise<IUser | undefined> => {
  return await repository.findById({ id: opts.id });
};

// after
const findUser = (opts: { id: string }): Promise<IUser | undefined> => {
  return repository.findById({ id: opts.id });
};
```

## A tail `.then`

One step after the call is a `.then`, not an await. `@venizia/prefer-promise-tail` only reports it.
`devz codemod async-style --tail --write <path>` rewrites a site whose await is the first statement
and a call; review each rewrite and fix the other reports by hand. A call that throws before it
returns a promise rejects in the `await` form but throws in the `.then` form, so a caller's
`.catch` misses it: the same reason an implementation of a Promise contract keeps `async` (V-C-58).

```ts
// before
const nameOf = async (opts: { id: string }): Promise<string> => {
  const user = await findUser(opts);

  return user?.name ?? 'unknown';
};

// after
const nameOf = (opts: { id: string }): Promise<string> => {
  return findUser(opts).then((user) => {
    return user?.name ?? 'unknown';
  });
};
```

## Independent work: `Promise.all`

```ts
// before: the second call waits for the first for no reason
const pageOf = async (opts: { id: string }): Promise<IPage> => {
  const user = await findUser(opts);
  const orders = await findOrders(opts);

  return { user, orders };
};

// after
const pageOf = (opts: { id: string }): Promise<IPage> => {
  return Promise.all([findUser(opts), findOrders(opts)]).then(([user, orders]) => {
    return { user, orders };
  });
};
```

## At most N at once: `Execution.withLimit`

`tasks` are functions that start the work; `limit` is a positive integer. The results come back in
task order. Import `Execution` from `@venizia/ignis-helpers/core`, safe in a browser.

```ts
import { Execution } from '@venizia/ignis-helpers/core';

// right: at most 4 at once
const pagesOf = (opts: { ids: string[] }): Promise<IPage[]> => {
  const tasks = opts.ids.map((id) => {
    return () => {
      return fetchPage({ id });
    };
  });

  return Execution.withLimit({ tasks, limit: 4 });
};
```

## A time limit: `Execution.withTimeout`

It rejects with an `ApplicationError` of status 504 after `timeoutMs`; the call itself keeps running,
a promise cannot be cancelled. `message?` sets the error text. The helper takes milliseconds: your own
timeout option stays an `IDuration` (V-C-27), converted at the call.

```ts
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
    timeoutMs: 5_000,
  });
};
```

## Wait: `Execution.sleep`

`await` fits between two steps; a pause that ends a function is a `.then`.

```ts
import { Execution } from '@venizia/ignis-helpers/core';

// right
const jobStateOf = async (opts: { id: string }): Promise<string> => {
  await Execution.sleep({ ms: 200 });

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

## When await is right

Three cases: dependent awaits, `try`/`catch`/`finally` (or `using` / `await using`, whose disposal is an
implicit `finally`) around the await, and an ordered loop.

```ts
// right: dependent steps, each needs the one before, a .then chain would nest
const user = await findUser({ id });
const orders = await findOrders({ userId: user?.id });
const newest = orders[0];

return findInvoices({ orderId: newest?.id });

// right: try / finally around the await
try {
  await save({ user });
} finally {
  lock.release();
}

// right: using, the resource is disposed when the function ends, so the await stays inside it
using store = EventStore.open({ root });
await store.flush();

// right: a loop that must run in order
for (const step of steps) {
  await step.run();
}
```
