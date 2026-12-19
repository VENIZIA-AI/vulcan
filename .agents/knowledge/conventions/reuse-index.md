---
type: Convention
title: Reuse index - what already exists in IGNIS, ARDOR and VULCAN
description: Instead of X use Y - the framework helper that replaces a raw platform call, a hand-made type or a second implementation, with its import entry and a real call.
tags: [reuse, framework, rules]
---

# Reuse index - what already exists in IGNIS, ARDOR and VULCAN

<!-- okf:generated:contents start -->

**Contents**

- [1. Instead of a raw platform call](#1-instead-of-a-raw-platform-call)
- [2. Types and small building blocks](#2-types-and-small-building-blocks)
- [3. Dependency injection](#3-dependency-injection)
- [4. Data layer (IGNIS)](#4-data-layer-ignis)
- [5. HTTP layer (IGNIS)](#5-http-layer-ignis)
- [6. Infrastructure helpers (IGNIS, each a `BaseHelper`)](#6-infrastructure-helpers-ignis-each-a-basehelper)
- [7. ARDOR](#7-ardor)
- [8. VULCAN (`cli`, `atlas`, `okf` do not depend on IGNIS)](#8-vulcan-cli-atlas-okf-do-not-depend-on-ignis)
- [9. Test support](#9-test-support)
- [10. Already enforced by lint (the mechanical part of this index)](#10-already-enforced-by-lint-the-mechanical-part-of-this-index)

<!-- okf:generated:contents end -->

Read this before you write a helper, a type alias or a raw platform call (`V-P00-005`).

- Every IGNIS name below was checked against the 0.5.1 source of `ignis/packages` on 2026-12-19, and every ARDOR name in section 7 against `ardor/packages` at 0.5.1-3 the same day: it is an export, its source file exists, and the members and parameters of the rows that changed in 0.5.1 were read in their files. The other rows keep their check of 2026-12-16, and the VULCAN rows were not checked again. The source file is given so the signature can be read; a line number is not, it goes stale.
- "Entry" is the shortest browser-safe or narrowest entry that exports the name. `@venizia/ignis-helpers/common` and `/core` are browser-safe; the root `@venizia/ignis-helpers` also exports them. `@venizia/ignis` re-exports all of `@venizia/ignis-kernel` and `@venizia/ignis-connectors/postgres`. `@venizia/ardor` re-exports `ardor-kernel`, `ardor-react` and `ardor-admin`.
- An example is one real call shape; where only the member name was read (not every parameter) the cell says "see file".
- Not listed: anything whose export entry could not be confirmed.

## 1. Instead of a raw platform call

| You are about to write | Use | Entry | Example | Source |
|---|---|---|---|---|
| `process.env.X`, `Number(process.env.X)` | `AppEnvs` | `@venizia/ignis-helpers` | `AppEnvs.getRequired(EnvironmentKeys.APP_ENV_POSTGRES_PORT, { transform: (raw) => Parser.toNumber({ input: raw }) })`; `AppEnvs.get(key, { defaultValue: '127.0.0.1' })` | `ignis/packages/helpers/src/modules/env/app-env.ts` |
| `NODE_ENV === 'production'` | `Environment` | `@venizia/ignis-helpers` | `Environment.is({ name })` | same file |
| an env key as a string | `EnvironmentKeys` (extend it in the app) | `@venizia/ignis` | `class EnvironmentKeys extends BaseEnvironmentKeys { static readonly APP_ENV_X = 'APP_ENV_X'; }` (`ignis/examples/vert/src/common/environments.ts`) | `ignis/packages/core-server/src/common/environments.ts` |
| `await new Promise((r) => setTimeout(r, ms))` | `Execution.sleep` | `@venizia/ignis-helpers/core` | `await Execution.sleep({ duration: { value: 200, unit: DurationUnits.MILLISECOND } })` | `ignis/packages/helpers/src/modules/execution/execution.ts` |
| `Promise.race([call, timer])` | `Execution.withTimeout` | `@venizia/ignis-helpers/core` | `await Execution.withTimeout({ call: () => load(), timeout: { value: 5, unit: DurationUnits.SECOND } })` | same file |
| a hand-made worker pool over promises | `Execution.withLimit` | `@venizia/ignis-helpers/core` | `await Execution.withLimit({ tasks, limit: 5 })` | same file |
| a promise nobody awaits | `Execution.fireAndForget` | `@venizia/ignis-helpers/core` | see file | same file |
| a retry loop with backoff | `Retry.run` | `@venizia/ignis-helpers/core` | `await Retry.run({ operation: 'load', maxAttempts: 3, execution: ({ attempt }) => load() })` | `ignis/packages/helpers/src/modules/retry/retry.ts` |
| `parseInt`, `parseFloat`, `Number(x)` | `Parser.toNumber`, `Parser.toInteger`, `Parser.toFloat` | `@venizia/ignis-helpers/core` | `Parser.toNumber({ input: raw })`; with a fallback: `Parser.toInteger({ input: raw, orElse: ... })` (see file) | `ignis/packages/helpers/src/modules/parser/number.ts` |
| `x === 'true'` | `Parser.toBoolean` | `@venizia/ignis-helpers/core` | see file | `ignis/packages/helpers/src/modules/parser/boolean.ts` |
| `value === '' ? undefined : value` | `Parser.blankToUndefined` | `@venizia/ignis-helpers/core` | `Parser.blankToUndefined({ input: AppEnvs.get('APP_ENV_SQLITE_URL') }) ?? DEFAULT_URL` | `ignis/packages/helpers/src/modules/parser/text.ts` |
| `typeof x === 'object' && x !== null` | `Parser.isRecord`, `Parser.isPlainObject` | `@venizia/ignis-helpers/core` | `Parser.isRecord(value)` | `ignis/packages/helpers/src/modules/parser/guards.ts` |
| `error instanceof Error ? error : new Error(String(error))` | `Parser.toError` | `@venizia/ignis-helpers/core` | `Parser.toError({ error })` | `ignis/packages/helpers/src/modules/parser/error.ts` |
| case conversion by regex | `Parser.toSnakeCase`, `toCamelCase`, `toPascalCase`, `toKebabCase` | `@venizia/ignis-helpers/core` | see file | `ignis/packages/helpers/src/modules/parser/case.ts` |
| `'GET'`, `200`, `'content-type'` | `HTTP.Methods`, `HTTP.ResultCodes`, `HTTP.Headers` | `@venizia/ignis-helpers/common` | `HTTP.Methods.GET`; `HTTP.ResultCodes.RS_4.NotFound` | `ignis/packages/helpers/src/common/constants/http.ts` |
| `fetch(url)` on the server or in a helper | `NativeFetcher`, `NativeFetchNetworkRequest` | `@venizia/ignis-helpers/core` | methods `send`, `get`, `post`, `put`, `patch`, `delete` take `opts` and an optional zod `schema` | `ignis/packages/helpers/src/modules/network/http-request/fetcher/` |
| header merging, redirect and retry tests by hand | `HTTPHeader`, `HTTPRedirect`, `HTTPRetry`, `HTTPStatus` | `@venizia/ignis-helpers/core` | `HTTPHeader.merge({ layers })`; `HTTPRetry.isRetryable({ error, signal })` | `.../fetcher/common/utilities.ts` |
| string concatenation of URLs | `URLBuilder` | `@venizia/ignis-helpers/core` | `URLBuilder.toText({ baseURL, paths })`; `URLBuilder.resolve({ baseURL, url, scope })` | `ignis/packages/helpers/src/modules/network/url/url-builder.ts` |
| a query string by hand | `QueryString` | `@venizia/ignis-helpers/core` | `QueryString.toQueryString({ params })` | `.../network/url/query-string.ts` |
| `AbortSignal.any([...])` | `Cancellation` | `@venizia/ignis-helpers/core` | `Cancellation.any({ signals: [a, b] })` | `ignis/packages/helpers/src/modules/execution/cancellation.ts` |
| `crypto.randomUUID()` | `UUIDV7Generator`, `UUIDV4Generator` | `@venizia/ignis-helpers/uuid` (also `/core`) | `UUIDV7Generator.generate()` | `ignis/packages/helpers/src/modules/uid/uuid/` |
| `performance.now()` arithmetic | `Timing` | `@venizia/ignis-helpers/core` | `const from = Timing.seconds(); ...; Timing.seconds() - from`; `Timing.measure({ scope, task })` | `ignis/packages/helpers/src/modules/timing/timing.ts` |
| `await import('optional-package')` with a try/catch | `Modular` | `@venizia/ignis-helpers` | members `load`, `loadSync`, `register`, `assertInstalled` (see file) | `ignis/packages/helpers/src/modules/modular/modular.ts` |
| float money arithmetic | `Numeric` | `@venizia/ignis-helpers/numeric` | `price.mul({ by: quantity }).round({ digit: 2 })` | `ignis/packages/helpers/src/modules/numeric/numeric.ts` |
| date parsing and time zones | `TemporalHelper` | `@venizia/ignis-helpers/temporal` | instance methods `parse({ value, pattern, tz })`, `format`, `add`, `toWallClock` | `ignis/packages/helpers/src/modules/temporal/helper/helper.ts` |
| a slug by regex | `SlugHelper` | `@venizia/ignis-helpers/core` | `SlugHelper.slugify({ value })` | `ignis/packages/helpers/src/modules/slug/helper.ts` |
| masking secrets in logs | `Redact` | `@venizia/ignis-helpers/common` | `Redact.urlCredentials({ url })`; `Redact.toJSONSafe({ value })` | `ignis/packages/helpers/src/common/redact.ts` |
| tree build and walk | `TreeBuilder`, `TreeWalker` | `@venizia/ignis-helpers/core` | `TreeWalker.walk(opts)`; `TreeBuilder.build(opts)` | `ignis/packages/helpers/src/modules/tree/` |
| multipart and content-disposition handling | `Multipart`, `RequestReader` | `@venizia/ignis-helpers` | `Multipart.sanitizeFilename({ filename })`, `Multipart.contentDisposition({ filename, type })`, `RequestReader.readForm({ req })` | `ignis/packages/helpers/src/modules/request/` |

## 2. Types and small building blocks

| Need | Use | Entry | Example | Source |
|---|---|---|---|---|
| a set of allowed strings | `ConstClass`, `TConstValue` | `@venizia/ignis-helpers/common` | `class TransactionStates extends ConstClass { static readonly ACTIVE = 'ACTIVE'; }`; `type TTransactionState = TConstValue<typeof TransactionStates>`; `TransactionStates.isValid(value)` | `ignis/packages/helpers/src/common/const-class.ts` |
| `X \| null \| undefined` | `TNullable<X>` | `@venizia/ignis-helpers/common` | `transform?: (raw: string \| undefined) => TNullable<R>` | `ignis/packages/helpers/src/common/types/` |
| `X \| Promise<X>` | `TValueOrPromise<X>` (rule `V-C09-006`) | `@venizia/ignis-helpers/common` | `call: () => TValueOrPromise<T>` | same folder |
| `X \| (() => X)`, `X \| (() => Promise<X>)` | `TValueOrResolver<X>`, `TValueOrAsyncResolver<X>`; read with `Resolver.resolveValue` | `@venizia/ignis-inversion` | `name: TValueOrResolver<string>` | `ignis/packages/inversion/src/common/types.ts` |
| a concrete class producing `T` | `TClass<T>` | `@venizia/ignis-inversion` | `type TClass<T> = new (...args: never[]) => T` | same file |
| what a package exports | only what a user writes (rule `V-C04-006`); delete an export with no use outside its file and tests | - | the package entry lists the symbols the docs show | `packages/cli/base/rules/code/framework/V-C04-006.md` |
| flatten an intersection for display | `TPrettify<T>` | `@venizia/ignis-helpers/common` | - | `ignis/packages/helpers/src/common/types/utility.ts` |
| an on/off option with its own options | `TToggle<Options>` (`/common`), `Toggle` (`/core`) | `@venizia/ignis-helpers/...` | `search?: TToggle<ISearchRouteOptions>`; `Toggle.isUsed(options.includeCheck, { name: '[AuthorizeComponent] includeCheck' })`; `Toggle.pick(toggle, { name })` | `ignis/packages/helpers/src/modules/parser/toggle.ts` |
| a quantity with a unit | time: `IDuration`, `DurationUnits`, `DurationMultipliers`; size: `ISize`, `SizeUnits`, `SizeMultipliers` | `@venizia/ignis-helpers/common` | `{ value: 5, unit: DurationUnits.MINUTE }`; `DurationMultipliers.toMilliseconds(duration)`; `{ value: 10, unit: SizeUnits.MEGABYTE }`; `SizeMultipliers.toBytes(size)` | `ignis/packages/helpers/src/common/constants/duration.ts`, `size.ts` |
| an object with a scoped logger | `BaseHelper` | `@venizia/ignis-helpers/core` | `class XHelper extends BaseHelper { constructor() { super({ scope: XHelper.name }); } }` | `ignis/packages/inversion` (re-exported) |
| a logger outside a class | `LoggerFactory` | `@venizia/ignis-helpers/core` | `const logger = LoggerFactory.getLogger(['useAutosave'])` | `ignis/packages/helpers/src/modules/logger/factory/factory.ts` |
| an error | `getError`, `ApplicationError` | `@venizia/ignis-helpers/core` | `throw getError({ statusCode: HTTP.ResultCodes.RS_4.NotFound, message: '[NoteService][findOne] Note not found \| id: ...' })`; `ApplicationError.isApplicationError(error)`; `ApplicationError.fromUnknown({ error })` | `ignis/packages/inversion/src/modules/error/app-error.ts` |
| an error catalog | `TErrorDefinition`, `ErrorScopes`, `MessageCode` | `@venizia/ignis-helpers/core` | `export const MailErrors = { ... } as const satisfies Record<string, TErrorDefinition>` | `ignis/packages/core-server/src/components/mail/common/errors.ts` |
| lifecycle statuses of a record | `Statuses`, `CommonStatuses`, `UserStatuses` | `@venizia/ignis-kernel/statuses` (`Statuses`, `CommonStatuses`); `@venizia/ignis-kernel` (`UserStatuses`) | `Statuses.isValid(...)` (own check; does not extend `ConstClass`) | `ignis/packages/kernel/src/common/statuses/` |

## 3. Dependency injection

| Need | Use | Entry | Example | Source |
|---|---|---|---|---|
| inject a class | `inject` | `@venizia/ignis` | `@inject({ target: NoteRepository }) private readonly noteRepository: NoteRepository` | `ignis/packages/inversion` |
| a typed key for a value | `BindingKey.build` | `@venizia/ignis` | `BindingKey.build<IHealthCheckOptions>({ key: '@app/health-check/options' })` | `ignis/packages/inversion/src/modules/binding/common/constants.ts` |
| lifetime | `BindingScopes` | `@venizia/ignis` | `@service({ scope: BindingScopes.SINGLETON })` | same file |
| stereotype decorators | `model`, `repository`, `service`, `controller`, `datasource`, `component`, `configuration`, `provide` | `@venizia/ignis` | see section 4 | `ignis/packages/kernel/src/metadata/` |
| a new stereotype | `ArtifactTypes.define` | `@venizia/ignis` | rule `V-C04-001` | `ignis/packages/kernel/src/helpers/inversion/common/constants.ts` |
| base of a service | `BaseService` | `@venizia/ignis` | `class NoteService extends BaseService` | `ignis/packages/kernel/src/services/base.ts` |
| base of a component | `BaseComponent` | `@venizia/ignis` | `ignis/packages/core-server/src/components/health-check/component.ts` | `ignis/packages/kernel/src/components/base.ts` |
| base of a value provider | `BaseProvider` | `@venizia/ignis` | `class DefaultRestDataProvider extends BaseProvider<IDataProvider<TResource>>` | `ignis/packages/kernel` |

## 4. Data layer (IGNIS)

| Need | Use | Entry | Example | Source |
|---|---|---|---|---|
| define an entity | `ModelFactory.defineEntity`, `TEntityObject`, `one`, `many` | `@venizia/ignis-connectors/postgres` or `/sqlite` | `class Product extends ModelFactory.defineEntity({ table: productTable, relations: () => ({ ... }) }) {}` | `ignis/packages/connectors/src/relational/core/models/factory.ts` |
| id column | `PostgresIdEnricher`, `SqliteIdEnricher` | `/postgres`, `/sqlite` | `...PostgresIdEnricher.generateColumnDefs({ id: { dataType: 'string' } })` | `ignis/packages/connectors/src/relational/*/models/enrichers/` |
| created, modified, deleted columns | `PostgresTzEnricher`, `SqliteTzEnricher` | `/postgres`, `/sqlite` | `...SqliteTzEnricher.generateColumnDefs({ modified: { use: false } })` | same folders |
| created-by, modified-by columns | `PostgresUserAuditEnricher` | `/postgres` | see file | same folders |
| CRUD repository | `DefaultCRUDRepository`, `ReadableRepository`, `PersistableRepository`, `SoftDeletableRepository` | `@venizia/ignis-connectors/postgres` | `class ProductRepository extends DefaultCRUDRepository<typeof productTable> {}` | `ignis/packages/connectors/src/relational/postgres/repositories/` |
| SQLite repository | `DefaultSqliteRepository` | `@venizia/ignis-connectors/sqlite` | `class NoteRepository extends DefaultSqliteRepository<typeof noteTable> {}` | `ignis/packages/connectors/src/relational/sqlite/` |
| datasource | `BasePostgresDataSource` + `NodePostgresDriver`; `BaseSqliteDataSource` + `LibSQLDriver` | `/postgres` + `/postgres/node-postgres`; `/sqlite` + `/sqlite/libsql` | `@datasource({ driver: NodePostgresDriver }) class PostgresDataSource extends BasePostgresDataSource<IDataSourceConfigs>` | `ignis/examples/vert/src/datasources/postgres.datasource.ts` |
| remote (HTTP) repository | `HTTPRepository`, `HTTPDataSource` | `@venizia/ignis-connectors/http` (ARDOR: `@venizia/ardor/repository`) | `class ProductRepository extends HTTPRepository<IProduct>` | `ignis/packages/connectors/src/http/` |
| search repository | `DefaultSearchRepository`, `SearchCollectionFactory`, `SearchControllerFactory` | `@venizia/ignis-connectors/search`, `/search/controllers` | see files | `ignis/packages/connectors/src/search/core/` |
| filter and where types | `TFilter`, `TWhere` | `@venizia/ignis` | `find({ filter: { where: { code } } })` | `ignis/packages/filter` |
| query-string schema of a filter | `QuerySchemaFactory.build` | `@venizia/ignis-filter/schemas` | see file | `ignis/packages/filter/src/schemas/builder.ts` |
| run inside a transaction or a scope | `Execution.run`, `ExecutionModes` | `@venizia/ignis` | `Execution.run({ mode: ExecutionModes.SCOPED, ... })` (`ignis/examples/sqlite-quickstart/src/services/task.service.ts`) | `ignis/packages/helpers/src/modules/execution/execution.ts` |

## 5. HTTP layer (IGNIS)

| Need | Use | Entry | Example | Source |
|---|---|---|---|---|
| CRUD routes of a repository | `CRUDControllerFactory.build`, `CRUDRoutes` | `@venizia/ignis` | `CRUDControllerFactory.build({ repository: NoteRepository, routes: { ...CRUDRoutes.READ, create: true } })` | `ignis/packages/kernel/src/controllers/factory/controller.ts` |
| a hand-written controller | `BaseRESTController`, `controller`, `get`, `post`, `del`, `api` | `@venizia/ignis` | `@get({ configs: RouteConfigs['/4'] })` (`ignis/examples/vert/src/controllers/test/controller.ts`) | `ignis/packages/kernel/src/controllers/rest/base.ts` |
| route config type | `IAuthRouteConfig` | `@venizia/ignis` | `} satisfies Record<string, IAuthRouteConfig>` | `ignis/packages/kernel` |
| handler context type | `TContextOf`, `TRouteContext` | `@venizia/ignis` | `getWithDecorator(context: TContextOf<(typeof RouteConfigs)['/4']>)` | `ignis/packages/kernel` |
| response and parameter schemas | `OpenAPIResponse`, `OpenAPISchema` | `@venizia/ignis` | `OpenAPIResponse.jsonContent({ description, schema })`; `OpenAPISchema.idParams({ idType })`; `OpenAPIResponse.errors()` | `ignis/packages/kernel/src/models/common/schemas.ts` |
| application | `BaseApplication` | `@venizia/ignis` | `class Application extends BaseApplication { override preConfigure() { this.component(HealthCheckComponent); } }` | `ignis/packages/core-server/src/applications/base.ts` |
| ready-made components | `HealthCheckComponent`, `APIReferenceComponent`, `AuthenticateComponent`, `AuthorizeComponent` (`@venizia/ignis`); `MailComponent` (`/mail`); `StaticAssetComponent` (`/static-asset`); `SocketIOComponent` (`/socket-io`); `WebSocketComponent` (`/websocket`) | as listed | `this.component(APIReferenceComponent)` | `ignis/packages/core-server/src/components/` |
| gRPC controller | `BaseGRPCController` | `@venizia/ignis` | `ignis/examples/grpc-test` | `ignis/packages/core-server/src/controllers/grpc/base.ts` |
| in-process events | `EventBus` | `@venizia/ignis` | see file | `ignis/packages/kernel/src/events/event-bus.ts` |

## 6. Infrastructure helpers (IGNIS, each a `BaseHelper`)

| Need | Use | Entry |
|---|---|---|
| Redis | `RedisSingleHelper`, `RedisClusterHelper`, `RedisSentinelHelper`, `RedisHelperFactory` | `@venizia/ignis-helpers` (source `src/modules/redis/`) |
| queues | `BullMQHelper` (`/bullmq`), `KafkaProducerHelper`, `KafkaConsumerHelper` (`/kafka`), `MQTTClientHelper` (`/mqtt`), `SequentialQueueHelper` (source `src/modules/queue/`) | `@venizia/ignis-helpers/...` |
| cron | `CronHelper` | `@venizia/ignis-helpers/cron` |
| storage | `DiskHelper` (root), `BunS3Helper` (`/bun-s3`) | `@venizia/ignis-helpers` |
| crypto | `AES`, `RSA`, `ECDH`, `Hash`, `CredentialHash` | `@venizia/ignis-helpers` (source `src/modules/crypto/algorithms/`) |
| worker threads | `WorkerPoolHelper` | `@venizia/ignis-helpers` |
| WebSocket server | `WebSocketServerHelper` | `@venizia/ignis-helpers` |

Entries resolved by `scripts/surface.ts`: the Redis helpers, `SequentialQueueHelper`, `DiskHelper`, `WorkerPoolHelper`, `WebSocketServerHelper` and the crypto classes come from the root `@venizia/ignis-helpers` (`ECDH` also from `/core`); the Kafka helpers from `/kafka`.

## 7. ARDOR

| Need | Use | Entry | Example | Source |
|---|---|---|---|---|
| any hook | the `Ardor` namespace | `@venizia/ardor` | `Ardor.useRepository({ target: ProductRepository })` | `ardor/packages/ardor/src/namespace/index.ts` |
| container access in a component | `useRepository`, `useService`, `useProvider`, `useInjectable`, `useComponent`, `useConfiguration` | `@venizia/ardor-react` | `Ardor.useService({ target: OrderService })` | `ardor/packages/react/src/injection/use-artifact.ts` |
| translation | `useTranslate` | `@venizia/ardor-admin` | `const translate = Ardor.useTranslate()` | `ardor/packages/admin/src/i18n/use-translate.ts` |
| debounce, autosave | `useDebounce`, `useAutosave` | `@venizia/ardor-react` | `Ardor.useDebounce({ value, delay: { value: 300, unit: DurationUnits.MILLISECOND } })` returns `{ debouncedValue }` | `ardor/packages/react/src/editing/` |
| `localStorage` state | `useStoredState`, `BrowserStorage`, `StorageCodec` | `@venizia/ardor-react`, `@venizia/ardor-kernel` | `BrowserStorage.get({ key, fallback })`; `BrowserStorage.set(...)`; `BrowserStorage.remove({ key })` | `ardor/packages/kernel/src/browser/storage.ts` |
| `navigator.clipboard` | `useCopyToClipboard`, `BrowserClipboard` | `@venizia/ardor-react`, `@venizia/ardor-kernel` | `await BrowserClipboard.writeText({ text })` | `ardor/packages/kernel/src/browser/clipboard.ts` |
| download a blob | `BrowserFile` | `@venizia/ardor-kernel` | `BrowserFile.save({ blob, filename })` | `ardor/packages/kernel/src/browser/file.ts` |
| `window.matchMedia`, sizes, observers | `useMediaQuery`, `useBreakpoint`, `useWindowDimensions`, `useElementSize`, `useResizeEffect`, `useIntersection` | `@venizia/ardor-react` | `Ardor.useMediaQuery({ query })` | `ardor/packages/react/src/viewport/` |
| online, visibility, before-unload | `useOnlineStatus`, `useDocumentVisibility`, `useBeforeUnload` | `@venizia/ardor-react` | - | same folder |
| `window.confirm` | `useConfirm` | `@venizia/ardor-react` | - | same folder |
| runtime config (`import.meta.env`, injected config) | `RuntimeConfig` | `@venizia/ardor-kernel` | `RuntimeConfig.get({ ..., defaultValue })`, `RuntimeConfig.getRequired(...)` (see file for the key option) | `ardor/packages/kernel/src/application/runtime-config.ts` |
| auth token | `AuthTokenStore` | `@venizia/ardor-kernel` | `AuthTokenStore.read()` | `ardor/packages/kernel/src/auth/token.store.ts` |
| HTTP | `DefaultNetworkRequestService`, `HTTPDataSource`, `HTTPRepository` | `@venizia/ardor-kernel`, `@venizia/ardor/repository` (re-exports `@venizia/ignis-connectors/http`) | see the IGNIS row "remote (HTTP) repository" | `ardor/packages/kernel/src/network/request.service.ts`, `ardor/packages/kernel/src/repository/index.ts` |
| data and auth providers | `DefaultRestDataProvider`, `CountRestDataProvider`, `DefaultAuthProvider`, `DefaultAuthService` | `@venizia/ardor-admin`, `@venizia/ardor-kernel` | bound through `CoreBindings.REST_DATA_PROVIDER_OPTIONS` | `ardor/packages/admin/src/data/` |
| list filter to query | `ListFilterBuilder` | `@venizia/ardor-admin` | `ListFilterBuilder.build({ params })` | `ardor/packages/admin/src/data/list-filter.builder.ts` |
| show an error | `useNotifyError`, `ErrorText` | `@venizia/ardor-admin` | `ErrorText.toDisplayed({ error })` | `ardor/packages/admin/src/error/text.ts` |
| a feature module | `Feature.define` | `@venizia/ardor-admin` | `Feature.define({ name, resources, routes, menu, messages, artifacts, permissions })` | `ardor/packages/admin/src/feature/registry.ts` |
| application | `ArdorApplication`, `BaseArdorApplication` | `@venizia/ardor-admin` | `ardor/examples/5-mins-qs/src/application.ts` | `ardor/packages/admin` |
| roles and permissions | `useRoles`, `RolePermissionProvider` | `@venizia/ardor-admin`, `@venizia/ardor-kernel` | - | - |
| constants | `App`, `RequestTypes`, `RepositoryTypes`, `CoreBindings`, `LocalStorageKeys` | `@venizia/ardor-kernel` | `App.DEFAULT_DEBOUNCE_TIME` | `ardor/packages/kernel/src/common/constants.ts` |
| test doubles | `FakeStorage`, `FakeClipboard`, `FakeMatchMedia`, `FakeResizeObserver`, `FakeIntersectionObserver`, `assertArdorApplicationBoots` | `@venizia/ardor-kernel/testing`, `@venizia/ardor/testing` | - | generated list `ardor/.agents/knowledge/reference/public-surface.md` |

The complete, generated list of ARDOR exports is `ardor/.agents/knowledge/reference/public-surface.md` (regenerated by `make surface-gen`). IGNIS has no such file - see `questions.md`, decision 12.

## 8. VULCAN (`cli`, `atlas`, `okf` do not depend on IGNIS)

| Need | Use | Source |
|---|---|---|
| a set of allowed strings | `ConstClass` (own copy), `TConstValue` from `@venizia/vulcan-okf` | `vulcan/packages/cli/src/common/types.ts` |
| parse JSON safely, read a property | `JSONValue.parse({ text })`, `JSONValue.readProperty({ value, key })` | `vulcan/packages/cli/src/common/json.ts` |
| message of an unknown error | `TextValue.messageOf({ error })` | `vulcan/packages/cli/src/common/text.ts` |
| is it a record | `RecordValue.isRecord(value)` | `vulcan/packages/cli/src/common/record.ts` |
| a read that may throw, with a fallback | `Fallback.of({ read, orElse })` | `vulcan/packages/cli/src/common/fallback.ts` |
| read a project file | `ProjectFileReader.text({ file })`, `ProjectFileReader.jsonObject({ file })` | `vulcan/packages/cli/src/common/file-reader.ts` |
| exit codes and command names | `ExitCodes`, `VulcanCommands` | `vulcan/packages/cli/src/common/constants.ts` |
| frontmatter | `OkfFrontmatter.split({ text })`, `OkfFrontmatter.parseMapping({ yaml })` | `@venizia/vulcan-okf` |

`vulcan/packages/board` does depend on IGNIS and must use sections 1 to 5.

## 9. Test support

| Need | Use | Entry |
|---|---|---|
| assert a rejection, spawn a process, a repo-local tmp folder | `Rejection`, `Spawn`, `RepoTmp` | `@venizia/dev-configs/testing` (source `ignis/packages/dev-configs/src/testing/`) |
| set an env value for a test | `AppEnvs.set(key, value)` | `@venizia/ignis-helpers` |

## 10. Already enforced by lint (the mechanical part of this index)

`@venizia/prefer-framework-api` reads two tables in `ignis/packages/dev-configs/src/linters/house/`:

- `FrameworkAPIPatterns.TABLE` (`framework-api-patterns.ts`): `instanceof ApplicationError`, `process.env`, env boolean comparison, env read conversion, web storage, localhost URL, `setTimeout` + `Promise.race` (`promise-race-timeout`), `parseInt` and `parseFloat` (`parse-number`), raw `fetch` (`raw-fetch`), `AbortSignal.any` (`abort-signal-any`), a numeric status literal (`http-status-literal`).
- `BrowserAPIPatterns.TABLE` (`browser-api-patterns.ts`): `matchMedia`, window size, `ResizeObserver`, `IntersectionObserver`, online status, document visibility, before-unload, clipboard write, `confirm`.

Other house rules that enforce a row above: `@venizia/prefer-execution-sleep`, `@venizia/prefer-tnullable`, `@venizia/prefer-shared-value-types` (`X | Promise<X>`), `@venizia/prefer-http-method`, `@venizia/no-new-error`, `no-restricted-properties` (`crypto.randomUUID`).
