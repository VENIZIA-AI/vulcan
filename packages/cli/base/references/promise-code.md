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

One step after the call is a `.then`, not an await. `@venizia/prefer-promise-tail` only reports it;
`devz codemod async-style --tail` rewrites it, and you review each rewrite. A call that throws before it
returns a promise rejects in the `await` form but throws in the `.then` form, so a caller's `.catch`
misses it: the same reason an implementation of a Promise contract keeps `async` (V-C-58).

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
const user = await findUser(opts);
const orders = await findOrders(opts);

// after
const [user, orders] = await Promise.all([findUser(opts), findOrders(opts)]);
```

## At most N at once: `Execution.withLimit`

`tasks` are functions that start the work; `limit` is a positive integer. The results come back in
task order.

```ts
import { Execution } from '@venizia/ignis-helpers';

// before (review): every call at once
const pages = await Promise.all(
  ids.map((id) => {
    return fetchPage({ id });
  }),
);

// after
const tasks = ids.map((id) => {
  return () => {
    return fetchPage({ id });
  };
});
const pages = await Execution.withLimit({ tasks, limit: 4 });
```

## A time limit: `Execution.withTimeout`

It rejects with an `ApplicationError` of status 504 after `timeoutMs`; the call itself keeps running,
a promise cannot be cancelled.

```ts
// before: the timer stays when the call wins
const user = await Promise.race([fetchUser({ id }), timeoutAfter({ ms: 5_000 })]);

// after
const user = await Execution.withTimeout({
  call: () => {
    return fetchUser({ id });
  },
  timeoutMs: 5_000,
});
```

## Wait: `Execution.sleep`

```ts
await Execution.sleep({ ms: 200 });
```

## Background work: `Execution.fireAndForget`

A rejection is logged under `scope`; nothing awaits it.

```ts
// before (review): a failure is an unhandled rejection
audit.write({ event });

// after
Execution.fireAndForget({ scope: 'Audit', execution: audit.write({ event }) });
```

## A hook: `.then`, `.catch` and an AbortController

```tsx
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

## When await is right

Three cases: dependent steps, `try`/`catch`/`finally` (or `using`, whose disposal is an implicit
`finally`) around the await, and an ordered loop.

```ts
// dependent steps: each needs the one before, a .then chain would nest
const user = await findUser({ id });
const orders = await findOrders({ userId: user?.id });
const newest = orders[0];

return findInvoices({ orderId: newest?.id });

// try / finally around the await
try {
  await save({ user });
} finally {
  lock.release();
}

// using: the resource is disposed when the function ends, so the await stays inside it
using store = EventStore.open({ root });
await store.flush();

// a loop that must run in order
for (const step of steps) {
  await step.run();
}
```
