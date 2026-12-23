# Changelog

All notable changes to this project are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this
project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.5.0] - 2026-12-23

### Upgrading from 0.4

- **Update `@react-carburetor/core` and `@react-carburetor/lint` together.** The protocol between them changed, and
  the plugin refuses a binary of another version.
- **Look at `useEffects` that declare something conditionally.** An effect a pass does not declare is now cleaned up at
  once; before, it stayed until unmount. Code that declared an effect once and then skipped it has to keep declaring it.
- **Hooks in components are reported as errors by the recommended lint preset**, those of
  `@react-carburetor/core/interop` included. Allow them with
  `"carburetor/no-react-hooks-in-components": ["error", {"allow": ["@react-carburetor/core/interop"]}]`, or set the rule
  to `off`.

### Added

- `ResourceCache.setAnswer(args, data)` installs an answer the caller already has, such as what a save returned, as a
  fresh Success. A request in flight for the entry is cancelled and its awaiters resolve.
  `ResourceCache.updateAnswer(args, previous => next)` builds the answer from the current one:
  `updateAnswer(['all'], list => list?.map(replaceSaved))`; returning `undefined` changes nothing.
- `carburetor-lint --check-suppressions <paths>` reports disable directives that cover a whole file, name no rule or
  give no reason, and runs no rules.
- `ResourceCache.invalidateWhere((key, entry) => boolean)` marks the matching entries stale in one publication. An
  entry the condition itself removes or replaces after picking it is left alone.
- `keyedComputed((read, key) => ...)` returns one shared `Computed` per string or number key. A key nobody uses is
  left to the garbage collector; `0` and `-0` are one key. `carburetor/no-computed-get-in-computed` checks its body
  too.
- `carburetor/no-computed-in-render` (`error` in the recommended preset): a `computed` or `keyedComputed` created while
  a component renders is a new value every time, so nothing is memoized and the component resubscribes.
- `carburetor/no-props-in-computed` (`error` in the recommended preset): `this.props` or `this.state` in a computed body
  is not a dependency, so the value stays the one for the old prop. `this['props']` and `const {props} = this` count.
- `carburetor/prefer-function-component` (`warn` in the recommended preset): an `AntiHookComponent` whose only member is a
  `render` that displays `this.props` costs more than a function in `memo`: in a list of 2000 rows on 0.4.0, 1.6 times
  the mount time, 2.4 times the update time and 1 KB more memory per row.

### Changed

- An effect declared in `useEffects` (`useEffect`, `useStoreEffect`, `useEvent`) is cleaned up once a pass stops
  declaring it, and runs again when it is declared again. Before, `if (this.props.open) this.useEffect('socket', ...)`
  kept the socket until unmount after `open` turned false, and did not reopen it afterwards. A `useEffects` that
  returns early now ends the effects below the `return`. An effect declared outside `useEffects` still lives until
  unmount, and a pass that throws ends nothing.
- One handler may serve several events or stores in `useEvent`. Before, the second call with the same handler dropped
  the first registration, and only the last event was heard. Outside `useEffects` a handler still has one registration.
- A component keeps less per instance: the update callback, the view reader and the connection list exist once
  something uses them, and `render` is wrapped once per class instead of once per instance. In a list of 2000 rows,
  against 0.4.0, a row that only shows props takes 12% less memory, one with three effects 14% less, one that reads a
  store 3% less; mount and update times did not change measurably. Because of that
  `this.render` read off an instance is an ordinary method: bind it before calling it detached.
- `carburetor/no-react-hooks-in-components` is `error` in the recommended preset (was `off`) and also reports the hooks
  of `@react-carburetor/core/interop`: a component that needs a hook is an `AntiHookComponent`. A codebase that reads
  stores through that entry allows it with `{"allow": ["@react-carburetor/core/interop"]}`; one that keeps all its
  hooks sets the rule to `off`. The new options work by mask: `modules` says whose hooks are reported (`["*"]` for
  all, other libraries' included; off by default) and `allow` exempts some, as in `"react-router-dom#useNavigate"`. The `no-hooks` preset still works and is now part of the recommended one.
- The bridge/binary protocol is 4, because the three rules above add rule ids to the contract: update
  `@react-carburetor/core` and `@react-carburetor/lint` together.
- The README keeps installation and the core ideas, and shows the rest of the library in one short example each; its
  reference part moved to `docs/guide/`.

### Fixed

- A component that binds its render in the constructor (`this.render = this.render.bind(this)`), or assigns one that
  calls the previous, kept no subscriptions from it and never updated.
- A thrown value that has no text form (`throw Object.create(null)`, an error whose `message` getter throws) no longer
  breaks the report about it. Thrown by an effect cleanup, it hid the failures after it and threw a `TypeError` into
  the update or unmount. In development builds a write whose subscriber, event listener or computed threw it failed the
  same way, and so did `persist()` on a failed restore. A `console.error` that throws is contained there too.
- The linter follows an import alias, a namespace and a destructuring back to `computed`, `keyedComputed` and
  `storeEffect`. Before, `computed as derive` or `Engine.computed` slipped past the rules about computed bodies, and
  a renamed `storeEffect` past `require-subscription-disposal` and `prefer-store-effect`.
- `no-react-hooks-in-components` follows a hook through more than eight aliases.
- `ResourceCache` adds a new key to a state whose entry dictionary is frozen, sealed or non-extensible. Before,
  `load`, `suspend` and `refresh` of such a key failed with a `TypeError`.
- The words of a reason after ` -- ` in a disable directive are no longer read as rule names: before, a rule
  mentioned there was silenced too. `carburetor-disable-line` and `oxlint-disable-line` are honoured by the
  native linter.
- A listener of the cancelled request's `AbortSignal` may write to a `ResourceCache` during `refresh`. Before, the
  refresh then marked the entry loading over an answer the listener had set, with no request behind it, threw on an
  entry it had forgotten, and on a locked state could undo what it wrote to another key.
- A `ResourceCache` request whose publication fails takes back only what it wrote: what a subscriber wrote to the
  cache meanwhile stays, and the entry no longer reads as loading with no request behind it.
- The handle of a request replaced by `refresh` now always settles, in `ResourceCache` and `ResourceCarburetor`.
  When the replacement failed to start (the store disposed, the state not copyable or its publication failed) and
  the loader ignored the abort signal, the earlier `load` never resolved.
- A `watch` stopped from inside its own selector, or by an earlier subscriber of the same publication, stays
  stopped; before, a selector whose reads had moved filed the subscription again and `onChange` still ran.
- `createTestClock().attach` and a test scope drive a store created by the other module format (ESM or CJS).
  Before, `attach` threw and a scope left the store on real timers.
- `useCarburetorValue` keeps its subscription when the new one is refused, attaches the new one once more after the
  turn, and renders an inline selector's `-0` after `0`.
- A `CarburetorScope` records an owner without searching the ones it has, so many instances cost linear work. An
  instance the test clock cannot be attached to is now owned as well: its token stays free and `dispose()` closes it.
- `ResourceCache.abort()` and `abortAll()` no longer leave an entry reading as loading when an abort listener writes
  to a locked neighbour.
- A load replaced by a `refresh` that was itself superseded before starting no longer raises an unhandled rejection
  in `useResource` and `useResourceValue`.
- A `ResourceCarburetor` whose restart over a locked Pending state fails to publish reads as Idle.
- When recovering from a failed request or subscription fails too, the second failure reaches `setFailureHandler` and
  is printed in development instead of disappearing.
- `no-props-in-computed` sees the component's `this` handed over by `Reflect.apply(fn, this, args)`.
- A frozen state installed with `ResourceCache.setData` while a request runs takes its answer, failure or
  abort. Before, the write threw a `TypeError` and the entry kept reading as loading. A deeply frozen state also
  takes later loads, invalidations and removals.
- `ResourceCache.clear()` lets go of a request that its own removal of an earlier key started: with a loader that
  ignores the abort signal, that handle never settled.
- A resource entry read back from JSON and made non-extensible or sealed takes its answer and failure, in
  `ResourceCache` and `ResourceCarburetor`. Before, a field JSON had dropped could not be added back.
- A cache disposed by the caller's own code in the middle of an operation is no longer written: by an
  `invalidateWhere` condition, an error's `toString` or a clock. `forget` and `clear` do nothing on a disposed
  cache.
- `useResourceValue` asks nothing more of a source that released or moved the reader from inside `resolve`, lets go
  of everything when `unsubscribe` throws, and keeps the error of a refused subscription when the rollback fails.
- `no-props-in-computed` no longer takes a local or imported `Array` or `Reflect` for the global one.
- A test clock that throws while an answer is stamped fails the request in `ResourceCache` and `ResourceCarburetor`.
  Before, the entry kept reading as loading and `load()` handed out the rejected promise again. An answer of a
  superseded request no longer reads the clock.
- `ResourceCarburetor.clear()` run by a subscriber of an answer settled into a locked state stays cleared: the answer
  was remembered again afterwards and the next `load` served it without calling the loader.
- `ResourceCache.clear()` whose publication throws still lets go of the requests it cancelled.
- A `useResourceValue` reader released by the source's own `resolve`, selector or `subscribe` during a commit or an
  update is not attached again and keeps no registration.
- `persist()` whose subscription is refused leaves no registration behind and writes nothing afterwards; when one
  refuses to end, the disposer still ends the others and writes the last value.
- A computed whose source throws from `unsubscribe` releases its other sources too. A source it stops reading during
  an evaluation is reported instead of failing the evaluation.
- A clock that disposes its store while being attached no longer revives it, and a timer scheduled during disposal
  is cancelled.
- An `AntiHookComponent` whose source throws from `unsubscribe` still releases its other subscriptions. A refused new
  subscription restores the previous one and leaves nothing behind that the source registered before throwing.
- `useEffect` and `useEvent` called from a cleanup while the component unmounts register nothing, and are reported:
  nothing would ever release what they set up.
- A cleanup that throws `undefined` reaches `setFailureHandler` as `undefined`, not as an `Error` made for it.
- A token-less `hydrate()` restores an instance once when another instance's restore creates it; before, the result
  depended on the order of the payload's keys. A payload is let go once restored, and on `dispose()`.
- An `undo` or `redo` whose rollback check fails keeps the replay's error and returns the entry to where it was.
- `CarburetorChildScope` never hands its subtree a disposed scope. On React 18 under `StrictMode`, a boundary opened
  by a click threw `CarburetorScope: scope is disposed` from the first render that read a token.

## [0.4.0] - 2026-12-07

### Added

- `carburetor/max-folder-files` and `carburetor/max-folder-dirs` (`off` in the recommended preset): a folder that
  holds more than `max` files, or more than `max` subfolders, directly inside it (10 each by default) is reported on
  the folder. They are two separate rules, both native and CLI-only, and `["warn", {"max": 15}]` sets either limit.
  Ignored and never-walked folders and `.git` are not counted; an `overrides` entry naming the folder silences or
  retunes one.

- `carburetor/require-blank-line-before-tsdoc` (`off` in the recommended preset): a type, interface, enum,
  function, class, variable or default export whose TSDoc block has code right above it is reported at the comment,
  and `--fix` adds the blank line. A block that opens the file or a block, or shares the line of the code before it,
  is exempt; class members are not covered. It is not part of the `house-style` preset.

### Changed

- The bridge/binary protocol is 3, because the three rules above add rule ids to the contract. A plugin of this
  version refuses a `carburetor-lint` of protocol 2 (every 0.3.0 binary), as it refuses any binary of another protocol,
  and asks for a matching one.

### Fixed

- The native linter is built with `serde_json` 1.0.157, which fixes RUSTSEC-2026-0649 and RUSTSEC-2026-0650 (a
  `RawValue` read from a map skipped JSON validation; parsing untrusted input could overflow the stack). The
  dependency audit failed on the older pin, and the third-party notices follow the new lock file.
- The scheduled CI no longer fails on the newest clippy: the CSS parser's colon scan iterates its span instead of
  indexing `bytes` in a range loop.
- `UpdateThrottle`: an updater that throws `undefined` no longer takes the rest of its batch with it (it was taken for
  the infinite-loop guard); a thrown value that cannot be printed, or a `console.error` that throws, no longer leaves
  the flush timer unarmed, so later updates are delivered again; the timer is released before failures are reported, so
  an update scheduled from a failure handler gets a window of its own.
- `ResourceCache.suspend()` checks again after the key function whether the cache was disposed during it, as `load()`
  does, instead of answering a fresh entry from a disposed cache.
- Disposing a store whose test clock throws from `clearTimeout()` still cancels the other timers, runs the remaining
  cleanup steps and `didDispose()`, and rethrows the first failure.
- `createTestClock`: a nested `advance()` no longer sets the time back to the outer call's target, and `advance()`
  throws, as `runAll()` does, when a timer re-arms itself with no delay and time can never reach the target.
- `persist({partitions})`: a partition whose name contains `~` is notified of its changes (the subscription named it
  literally, while the engine records `a~b` as `a~0b`), so it is no longer left behind when a sibling's write brings
  the shared version up to date. A partition whose serialization threw (a throwing `toJSON()`) is retried by the next
  write, `flush()` or the disposer, as one whose `setItem` threw already was.
- `persist()`: a `toJSON()` that throws while the restored state is written back at connect goes to `onError` (or the
  failure handler) instead of ending the call before the subscription exists, so later changes are saved.
- `waitForUpdate()` accepts a source that notifies while `subscribe()` is still running: it resolves and releases
  the subscription once, instead of failing with a `ReferenceError` and leaving it registered.
- `CarburetorScope.dispose()` reads each owner's `dispose` once, inside the guarded block, so an owner whose `dispose`
  is a throwing getter (or a Proxy trap) no longer stops the others from closing, leaves the scope's records in place or
  keeps it attached to its parent; the first failure is still the one rethrown. An owner a factory returns while closing
  the scope is no longer disposed a second time when the scope already closed it, and a parent detaches its children
  before closing them instead of letting each one search the list.
- A second token-less `hydrate()` keeps an entry named `__proto__` that the first payload did not carry, instead of
  running the inherited setter and losing it.
- `flush(scope)` recognises a scope by its `Symbol.for` visit protocol rather than `instanceof`, so a scope made by the
  ESM copy of the package is flushed by the CJS copy's `flush()` (and the other way round) instead of silently
  doing nothing.
- `hydrate(state, tokens)` gives the same result whatever the order of `tokens`: the new payloads of all listed
  tokens are in place before the first factory runs, so a token that a factory reaches early is created once from its
  new payload, and an instance that already exists is restored before new ones are created. A payload that cannot be
  read (a throwing getter) stops the call before any scope state changes, and an older lazy payload of a listed token
  is dropped instead of being applied after the eager one.
- `CarburetorScope.get()` keeps no slot when `isInspectable` throws, and an owner that is a function is closed once
  and counts as released like any other owner.
- `storeEffect` holds a change the effect itself makes to the store it follows until that run has returned, so the
  order is run, cleanup, run, cleanup (the cleanup of an overlapping run was lost before). Runs chained this way are
  capped at 1000 and the overflow is reported once. The selector runs once at connect instead of twice, a first run
  that throws disposes the subscription and its cleanup before the error leaves, and a cleanup returned after the
  effect was stopped runs at once.
- `waitForUpdate()` settles whatever `unsubscribe` does: when it throws, the failure goes to the failure handler as a
  teardown failure and the promise still resolves, rejects on timeout or on disposal, instead of staying pending. The
  store lifecycle is shared by every copy of the package, so a store disposed by the CJS copy rejects a `waitForUpdate`
  of the ESM copy as disposed rather than as a timeout; `persist` and the devtools bridge see such a disposal too.
- `connectDevTools()` undoes the subscriptions it already made when connecting fails, and rethrows the original error;
  a failure while undoing goes to the failure handler.
- Event deliveries that keep queuing further events no longer run without end: after 1000 generated rounds the rest are
  dropped and the overflow is reported, as an endless write cascade is. A thrown value that cannot be printed, or a
  diagnostics report that throws, no longer interrupts the delivery of the rest of a transaction.
- `CarburetorHistory.undo()` and `redo()` take the entry off the stack only after the store has been read: a custom
  read that throws or changes the history while it runs no longer loses the step, and the call returns `false` when
  the selected entry is no longer the same.

## [0.3.0] - 2026-11-17

### Added

- `carburetor/max-render-lines` (`warn` in the recommended preset): a `render()` whose body holds more than `max` lines
  of code (30 by default; blank and comment-only lines do not count), with a pointer to split it into methods of the
  component. `["warn", {"max": 40}]` sets the limit, in the CLI's config and through the plugin. The ToDo demo's three
  longer renders are split into `render…()` methods.
- Functional CSS classes for Tailwind v4 projects (opt-in): eleven native rules check a methodology in
  which markup carries one class naming what an element does, and colours (Palette → Role → Tone)
  and components (Brick → Trait → Pattern → Function) are composed in floors that each use only the
  floor below. `valid-palette-token`, `valid-color-role`, `valid-tone-class`, `valid-trait-class`,
  `valid-pattern-class`, `valid-function-class`, `no-unknown-class-reference` and
  `no-duplicate-class` check the stylesheets; `require-function-class` checks `className`. They are
  off until `.carburetorrc.json` has a `classes` section naming the stylesheets, and report at
  `error` with it. `require-function-class` also reads `*ClassName` props, literal objects spread into an element and
  the props of `createElement`/`jsx` calls, checks a literal `data-*`/`aria-*` value against the values the
  Function's state blocks select (where they list two or more; `aria-*="false"` is never reported), and reports a
  literal colour in a `style` object (keywords such as `none`, `currentColor` and `transparent`, and paint servers such as
  `fill: url(#gradient)`, aside). The binary reads the stylesheets once, in parallel, into a class index before any
  file is checked; `--stdin` accepts a stylesheet buffer too. The plugin forwards the section, so
  `require-function-class` also reports through oxlint and ESLint once switched on in the host's
  config, and drops cached answers when a configured stylesheet changes. A stylesheet that does not
  scan gets one `valid-function-class` finding instead of passing unchecked. See
  `docs/functional-classes.md`.
- `carburetor/no-conflicting-classes` (functional classes, with a `classes` section): two classes of one `@apply`
  list that set the same property under the same variants — `px-4 px-2`, `shape-control shape-tall`, a Pattern and a
  Trait both setting the height — are reported at the second, since the order of `@apply` would decide the value.
  Classes are expanded through the index; properties Tailwind composes through its own variables are not compared.
- `carburetor/no-unused-class` (functional classes, off even with a `classes` section): a Palette token no Role reads,
  a Role no colour Brick or `var()` uses, and a Tone, Trait or Pattern no `@apply` names, across the configured
  stylesheets — for pruning; a Role used only from markup counts as unused. `--init-classes` writes palette steps for the dark theme only where a `[data-theme]`
  selector is configured, so its tokens and Roles pass it.
- A `root` key in `.carburetorrc.json` moves the directory `ignore`, `overrides` and `classes.css`
  resolve against.
- `carburetor-lint --init-classes <path>` writes a stylesheet with every functional-class floor
  filled with base classes (Palette, Roles behind the reset with a dark theme, Tones per family and
  delivery, base Traits, Patterns and example Functions), shaped by the configured vocabulary and
  passing every class rule. Without a config it also creates `.carburetorrc.json` with a `classes`
  section; it never edits an existing config or overwrites a stylesheet.

- `carburetor/no-store-read-in-effect-deps` (`warn` in the recommended preset): inside `useEffects`, a `this.useEffect`
  dependency taken with `getData()` (directly, through a constant of the method, or as a held dependency array) is
  reported with a pointer to `useStoreEffect`.
- `carburetor/require-hoisted-constant` (`warn` in the recommended preset): a `Set`/`Map` of constants, or a string
  assembled only from constants (imports and module-level `const`s), built inside a function on every call. Measured
  on V8: a per-call `new Set([x])` is about fifteen times slower than a hoisted one and a concatenation about four
  times, while a plain string literal costs nothing per call, so literals are not reported. Error messages and
  `throw`s are left alone. The engine's own three cases (`waitForUpdate`, `connectDevTools`, a resource cache read
  check) are hoisted.
- `carburetor/no-inline-store-effect` (`error` in the recommended preset): a selector or effect handed to
  `this.useStoreEffect` that is built on every render (an arrow, a function expression, a `.bind(...)`, or a function a
  constant of the same method holds). `useStoreEffect` keeps it as a dependency, so each render would unsubscribe,
  subscribe again and run the effect once more with no previous value.
- `carburetor/prefer-store-effect` (`warn` in the recommended preset): a store's `watch(select, onChange)` or a
  computed's `watch(onChange)` started by hand in a `this.useEffect` callback or in `componentDidMount`, with a pointer
  to `useStoreEffect`, which runs the effect for the current value, keeps the disposer and orders the cleanups. A
  `storeEffect(...)` started the same way is reported too, and a `storeEffect` or `watch` started in `render`, where
  every render would subscribe again; a handler defined in `render` runs later and is not entered.
- `carburetor/no-unrecognized-base` (`warn` in the recommended preset): a class that extends a project base imported
  from another file, not listed in `componentBases`/`storeBases`, and plainly uses the engine (`this.useCarburetor`,
  `this.useEffect`, `useEffects`, `this.draft`, …) is reported once with the list to add the base to. Before, every
  rule skipped such a class without a word.
- `useStoreEffect(name, store, select, effect)` on `AntiHookComponent` (and `useStoreEffect(name, computed, effect)`):
  an effect that follows store data. `effect(value, previous)` runs after mount and on each change of the selection,
  without a read in `render`, and what it returns is the run's cleanup. Before, a `getData()` dependency was compared
  only when something else re-rendered the component, so the field had to be read in `render` as well. The
  `AutosaveDraft` example uses it.
- `storeEffect(store, select, effect)` and `storeEffect(computed, effect)`, from the main entry and `/engine`:
  `useStoreEffect` without a component, for a server, a worker, an adapter or hooks code. The effect runs at once for
  the current value and after each change; a run's returned cleanup runs before the next run and when the returned
  disposer is called. `useStoreEffect` is built on it.
- `computed.watch((next, previous) => ...)` returns a disposer and calls back after each change the computed delivers,
  like a store's `watch(select, onChange)`; before, a computed offered only `subscribe(callback)` with an id to
  unsubscribe and a callback that received no value.

- A storage write `persist` cannot make (a full quota, a value that does not serialize), when no `onError` was given,
  reaches `diagnostics.setFailureHandler` with the source `persist`; before, it was dropped in every build. Without a
  handler nothing changes.
- `persist()` returns an `IPersistDisposer`: still a `TDisposer`, plus `flush()`, which writes now whatever storage
  is behind (a `throttleMs` window, a coalescing microtask, a notification a deferring scheduler has not delivered)
  and keeps mirroring, the window restarting from that write. It ignores `this` and its arguments, so it can be a
  `pagehide` or `visibilitychange` listener; `docs/examples/tooling.md` has the recipe. A notification delivered
  after it writes nothing more.

### Changed

- The bridge/binary protocol is now 2. The contract gained the rule ids added since 0.2.0
  (`no-store-read-in-effect-deps`, `require-hoisted-constant`, `no-inline-store-effect`, `prefer-store-effect`,
  `no-unrecognized-base`, `max-render-lines` and the eleven functional-class rules), the `classes` and `root` config keys and the
  `--init-classes` flag, so the plugin checks for a `carburetor-lint` of the same release and says so when an older one
  is installed.
- When the system refuses to start the native binary from inside the host (`spawnSync ... ENOMEM`, which
  `oxlint --type-aware` meets on Linux under the default overcommit heuristic), the error now names the cause and the
  two ways out: `vm.overcommit_memory=1` before linting, or `npx carburetor-lint`. README and troubleshooting
  describe the CI step.

- Through oxlint and ESLint, a rule's own options (`"carburetor/no-parent-import": ["error", {"roots": [...]}]`)
  now reach the native run, as they do on the CLI; before, only `settings.carburetor.ruleOptions` did and the
  entry's options were dropped without a word. This covers `no-parent-import`, `max-line-length`, `require-tsdoc`
  and `max-render-depth` (whose `max` the bridge used to ignore). `settings.carburetor.ruleOptions` still works; the
  rule's own entry wins for the same rule.
- `no-parent-import` switched on without `roots` no longer stays silent: the plugin reports once per run that it
  checks nothing, and the native CLI rejects such a configuration.
- CI: the Performance validation workflow runs in parallel parts (one Linux runner per part, a Windows runner for the
  native gates), each held to five minutes, where it ran for about half an hour on one runner; scenarios with no
  timed gate run several at a time. The native linter gains fixed-iteration benchmarks on bench-scale-tool.

- `require-subscription-disposal` also reports a `watch` whose disposer is thrown away (`store.watch(select,
  onChange);` or `computed.watch(onChange);` as a statement) and a `storeEffect(...)` statement, whose disposer would
  also run the effect's last cleanup; a store watching itself (`this.watch`) and code in test callbacks are left alone.
- `no-async-effect` also reports an `async` effect handed to `this.useStoreEffect` (inline, or a name bound to an
  async function), and `no-duplicate-effect-name` counts `this.useStoreEffect` names, which share one record with
  `this.useEffect`.
- `require-module-function` and `require-subscription-disposal` no longer report code inside a callback handed to a
  test registrar (`describe`, `it`, `test`, the `before*`/`after*` hooks and their `.only`/`.skip`/`.each(...)`
  chains), when that name is a global or an import. Test files no longer need an `overrides` entry for them.
- `waitForUpdate(store)` rejects at once with `waitForUpdate: the store was disposed` when the store is disposed
  while it waits, or was disposed before the call; before, it waited out the timeout and reported `no update`. The
  timeout stays on wall time.
- The `persist` throttle window runs on the store's clock: a `createTestClock()` attached through
  `createTestScope(overrides, {clock})` or `clock.attach(store)` advances it, so a test no longer needs
  `flush(store)` or runner fake timers to see a throttled write. Stores without a test clock keep wall time.
- README: a "Trade-offs" section answers what users found in the way — how the linter shapes the code and which
  rules to keep, writing lists without functions in render, the bridge's option and test-file behavior, effects
  driven by store data, the `0.x` status and minimum-release-age installs, `no-module-level-store` on client-only
  sites, and where precise subscriptions pay off.

- `useStoreEffect` called again with the same store, selector and effect (every re-render, since `useEffects` runs
  after each commit) returns at once: it no longer builds an effect closure and a dependency array to compare. A perf
  gate (`effects47/store-effect-rerender`) holds it.

### Fixed

- A `persist` write is no longer lost or late when the store is disposed first. `store.dispose()` (and so
  `scope.dispose()` and a child scope's unmount) now writes what `persist` still holds — a `throttleMs` window, a
  coalescing microtask, a notification a deferring scheduler or a transaction had not delivered — synchronously,
  then ends the mirroring. Before, a notification cancelled by the disposal was not written until the disposer ran,
  and a throttled write came from a timer that outlived the store and could overwrite what a new instance under the
  same key had stored.
- A `useStoreEffect` (or `storeEffect`) whose first run throws releases its watch before the error leaves; before,
  the watch stayed subscribed with no disposer to stop it. The same holds for a computed whose body throws on the
  first read: `computed.watch`, `storeEffect(computed, …)` and `useStoreEffect` with a computed throw that error and
  keep no subscription.
- A `storeEffect` (and `useStoreEffect`) run whose previous cleanup throws still runs; before, the new value was
  skipped until the next change. The cleanup's error is reported after the run, like any subscriber failure.
- A DevTools time-travel jump skips a store disposed since `connectDevTools` was called and applies to the rest;
  before, the disposed store threw in the middle of the jump, leaving the stores before it moved and the ones after it
  not.
- Calling a `persist` disposer a second time writes nothing, as the changelog for `flush` already promised; before,
  a change made between the two calls was written.

## [0.2.0] - 2026-11-15

### Added

- `@react-carburetor/core/engine`: the engine without React (stores, `computed`, resource caches, scopes,
  `persist`, history, DevTools), for a server, a CLI, a worker or an adapter for another UI library. It is the main
  entry minus the component base classes, `bind`, and the scope context, provider and child boundary; the classes
  are the same objects as in the main entry. React is now an optional peer dependency.
- `diagnostics.setFailureHandler((error, source) => ...)`: receives, in every build and with the original error, the
  exceptions the engine isolates instead of rethrowing (`delivery`, `transaction`, `settlement`, `update`,
  `computed`, `teardown`). Without a handler nothing changes: development reports text, production reports nothing.

### Changed

- A notification cascade that keeps writing stores (`transaction` delivery) or keeps deferring computations is cut
  after 1000 rounds and reported to the failure handler, instead of hanging the thread.
- The documentation of `persist` partitions states that the legacy whole-store entry is never removed, so clearing
  every partition entry restores the old state from it.
- Every child scope (`scope.child()`, `CarburetorChildScope`) is an instance of one class; a class used to be created
  per child, which made token lookups through many children polymorphic.
- A reader of an absent resource cache entry no longer allocates per notification while it waits for the entry, and
  `restore()` no longer keeps a write counter nothing read.
- `createTestClock()` also drives resource freshness: `ResourceCache` entries and `ResourceCarburetor` answers of a store
  that has the clock expire by the clock's time (continuing from wall time at the attach, so entries stamped earlier
  stay comparable), not by `Date.now()`. Stores without a clock are unchanged.
- README: "Without React" shows a renderer driven by `computed` and `watch` from the engine entry.
- Release and CI: `@react-carburetor/core` is published as the tarball the verified CI run packed, and its version
  is checked before anything is published; the release scripts start `npm` without `shell: true` plus an argument
  array; `npm trust github` is called with `--allow-publish`, which the registry now requires. The full test suite
  runs in three shards and the React 18 suite in two.

### Fixed

- The lint bridge treated any native exit status other than 2 as a clean run, so a crashed binary (a panic aborts
  the process) reported "no problems". Any status other than 0 or 1 is now an error naming the exit code or signal.

## [0.1.0] - 2026-10-28

Entries below record development history in change order; where contracts differ, the Public contract section is authoritative.

### Packages

- Published under the `@react-carburetor` scope: `@react-carburetor/core` (the library), `@react-carburetor/lint`
  (the `carburetor-lint` command and its launcher) and eight `@react-carburetor/lint-<platform>` packages that each
  carry one compiled binary: `w32-x64`, `w32-arm64`, `darwin-arm64`, `darwin-x64`, `linux-x64-gnu`,
  `linux-arm64-gnu`, `linux-x64-musl`, `linux-arm64-musl`. npm installs only the one that matches the machine.

### Public contract at first release

- **Components/effects:** Declare `render` as a method, not a class field.
  `useEffect(name, callBack, deps)` runs when dependencies change; a returned function cleans up before rerun and on unmount.
- **Watch:** `watch(select, onChange)` tracks selector reads and reports detached readonly
  `next`/`previous` values; it rejects class instances. Dispose it to stop watching. Use
  `subscribe(callback)` / `unsubscribe(id)` for every-write notifications. Public subscribe read
  sets are copied.
- **Resources/useResourceValue:** `useResourceValue(source, args, select, isEqual?)` requires a
  synchronous selector and returns a detached readonly selection without a writable facade. Load
  starts after commit. Class `useResource` is a read-only facade over the entry: assigning, defining or
  deleting a field on it throws TypeError for the built-in resource sources (the field-view facade);
  a custom `IResourceSource` without a `fieldView` hands out its plain view — readonly by type and
  contract, without runtime protection — and it subscribes to the entry fields the reader actually reads
  (`data` remains a whole-field dependency); sources without a field view use a whole-entry subscription.
  `IResourceSource` requires `resolve(args)` and `load(args)`.
- **History/snapshot:** Ordinary `snapshot()` copies plain containers and retains native/class
  references. History independently owns supported native graphs and rejects unsupported
  class/accessor endpoints. Override `captureHistory(own)` only when the wire form differs, not
  merely to customize snapshot copying. History supports the Carburetor family, not custom sources.
  Base `restore()` copies; history-owned replay may adopt an owned endpoint.
- **Scope/token:** Names are nonempty; duplicate token names warn in development without throwing, and
  an existing scoped instance is retained. Token IDs are caller-chosen names matching SSR hydration
  names. `scope.dehydrate()` includes only inspected instances and uses `snapshot()`; it is a detached
  copy for plain-tree data only, because `snapshot()`/`deepClone()` carry native `Map`/`Set`/`Date`
  leaves and class instances by reference, and `scope.hydrate()` clones its payload the same way.
  Cross-process payloads go through `JSON.stringify`; native leaves need their own serialization
  contract. `dehydrate`/`hydrate` belong to the scope, not to `ResourceCache`, which has its own
  `toJSON()`/`fromJSON()` and `snapshot()`/`restore()`. Base `toJSON()` returns live data; resource
  stores add their wire keys. `fromJSON()` adopts its input on base Carburetor (resource stores
  override behavior).
- **Selection/readCoverage:** Plain-object selections copy own enumerable string fields, normalize
  their descriptor flags, and omit symbols and non-enumerable fields. Arrays retain length, holes and
  own numeric indices, including non-enumerable ones; extra named and symbol keys are omitted. Array
  descriptor flags are not uniformly normalized: flat selections and sparse tracked detachment can
  preserve non-enumerable index flags, but descriptor-only changes are not a stable selection-equality
  guarantee. Ordinary Date copies time; Map/Set copy entries, ignoring extra own properties. Plain
  selector getters run once. Equality uses `Object.is` for leaves, compares Date time and Map/Set
  order, handles primitive-key collections, and is conservative for object-keyed collections. Class
  `connectSelection` may retain opaque live values conservatively; selector hooks reject classes, and
  resource selection rejects array/native subclasses. `readCoverage` is internal redundant-presence
  pruning, not a public paths API. Extension and drift protocols are internal; public path grammar is
  not stable.
- **State keys:** Trackable plain-container state is own enumerable string-keyed data. Development
  rejects symbols, accessors, non-enumerables, and non-index array keys; symbol writes and
  non-data draft definitions are rejected in every build.
- **Linter/CLI:** The registry has 27 rules (`native/src/rules/mod.rs`).
  `no-react-hooks-in-components` is off in recommended configuration; the optional `no-hooks`
  preset enables it at error severity. Human/JSON diagnostics, fix/dry-run, and exit codes
  0 (clean), 1 (findings), and 2 (tool/config/CLI failure) are supported.
- **Packaging/runtime:** React 18/19 are supported; `@types/react` is an optional peer. Production
  ESM/CJS exports support runtime interop; lint is a separate entry. Current `useComputedValue`,
  object-argument `ResourceCache` (development), and supersession-error paths require `WeakRef`.

### Added

- `persist` option `writeAfterRestore: 'changed' | 'always' | 'never'` (default 'changed'): right after a successful restore from `key`, the restored state is written back when its serialization differs from the stored text, so a `prune`, a migration or filled defaults no longer leave the old entry in storage until the first change. The write at connect does not move the `throttleMs` window; `'never'` keeps the previous behaviour; it cannot be combined with `partitions`.
- `persist` option `onCorrupt: 'keep' | 'reset'` (default 'keep', the previous behaviour): with `version` or a function `prune`, an unparseable stored entry or one the store rejects is kept and the subscription stops writing for the session; `'reset'` removes and reports it like `prune: true` does and keeps writing. Newer stored versions, failed migrations and throwing prune callbacks are never reset; it cannot be combined with `partitions`.
- `createTestClock()` takes over timers a store already scheduled: attaching a clock (`createTestScope(overrides, {clock})` for the overrides, or `clock.attach(store)` for a store outside a scope) moves the store's pending `after()` timers onto the clock with their full delay counted from the attachment, so constructor-time timers of instances built earlier run on it too. Disposers returned earlier keep working.
- `@react-carburetor/core/lint` checks the native binary before linting: `carburetor-lint --version` prints `carburetor-lint <version> protocol <N>` and the bridge compares N with its own once per binary. A binary from another build, or an older one without the flag, now gives one error that says to rebuild (`cargo build --release`) or install a matching `carburetor-lint`, instead of the config parser's `unknown key`.
- `flush(store)` and `flush(scope)` from `@react-carburetor/core/testing` also complete the writes `persist()` has queued for the stores they cover, past any `throttleMs` window and in `partitions` mode, so a test reads storage right after `flush` without `await`. A disposed `persist` writes nothing.
- `persist` option `prune` as a function receives a third argument, `merge(saved)`, that fills defaults and prunes unknown keys, so the callback can read the raw stored data and keep the built-in merge. Callbacks that ignore it behave as before.
- `createTestClock()` and `createTestScope(overrides, {clock})` in `@react-carburetor/core/testing`: stores handed out by that scope run `after()` on the clock (`advance(ms)`, `runAll()`, `now()`, `pending`) instead of the global `setTimeout`. Stores outside the scope, and timers set before a store is handed out, keep global timers.
- The build writes `dist/build-info.json` (version, commit, dirty flag and a hash of the sources), and `npm run check:dist` fails when `dist` is older than the sources or has no stamp. An app can run the checker from its `pretest` against a local checkout; it is not shipped in the package.
- Library sources are linkable with one export condition: `@react-carburetor/core`, `/interop` and `/testing` have a `carburetor-source` condition pointing at `lib/src` (rsbuild `resolve.conditionNames`, tsconfig `customConditions`), and imports inside `lib/src` are relative, so the app needs no `@/` alias or sub-path list. `dist` and the published files are unchanged; the consumer matrix gains a source-condition scenario.
- Release readiness: two more native platform packages, `@react-carburetor/lint-linux-arm64-musl` (Alpine on Apple Silicon and Graviton) and `@react-carburetor/lint-w32-arm64`, so the launcher covers eight platforms. Every platform package now ships `THIRD-PARTY-LICENSES.txt`, the notices of the Rust crates linked into its binary, generated from `cargo metadata` by `scripts/tools/release/attribution` and re-checked by the license workflow whenever the dependencies change.
- Release readiness: each platform binary is read and verified before it is packed (`scripts/tools/release/portability`): glibc builds need nothing newer than glibc 2.28 (they are built in `manylinux_2_28`), musl builds are static, Windows builds import no Visual C++ runtime (the C runtime is linked in), macOS builds link system libraries only and target macOS 11. The packed tarball is then installed next to the launcher and run, and `post-publish.yml` installs the published packages on every platform; `audit.yml` gates the release on known vulnerabilities; `node-floor` installs the packed library on the declared Node floor and the maintained lines above it.
- `CarburetorScope.child(localTokens)` and the `CarburetorChildScope` boundary: tokens listed as local are created and owned by the child scope, every other token resolves through the parent. Disposing the child leaves the parent alone; disposing the parent closes live children first. The boundary renders nothing on the server and before mount, creates its scope after commit and disposes it on unmount (StrictMode safe); its `tokens` are fixed for its lifetime, change them with a React `key`.
- `@action` (Stage 3 decorator): a synchronous store method that writes to `this.draft` publishes as one update, nested actions and `transaction` calls publish once, the return value is forwarded, and a `Promise`/thenable result warns in development. Types come from the method signature; the name `update` stays reserved.
- `persist(store, {previousKeys})`: when the current key is absent, the first existing key of the list is read (version envelope or legacy payload, through `migrate`), written under the new key, and removed only after a successful write. A present current key never reads the old ones.
- `@react-carburetor/core/testing`: `flush(target)` delivers a store's or scope tree's throttled notifications synchronously, without fake clocks; `createTestScope(overrides)` returns a scope with token overrides installed and a `Symbol.dispose` disposer.
- Lint: the opt-in `@react-carburetor/core/lint/house-style.oxlintrc.json` preset (`max-line-length`, `no-blank-line-after-tsdoc`, `no-parent-import`, `prefer-readonly-array-param`, `require-tsdoc`, `tsdoc-blank-line-before-tags`, `one-export-per-file`) and `plugin.configs['house-style']`; it complements `recommended`.
- Native linter: `.carburetorrc.json` `overrides: [{files, rules}]` set per-file severities and options (the last matching override wins, command-line severities still win); globs compile once at load.
- CI: a `Dependency licenses` workflow checks npm and native Rust dependency licenses against `scripts/tools/licenses/policy.json` (allow / review / deny, shipped and dev scopes) and is skipped while the dependency fingerprint is unchanged since the last passing run.
- Docs: the props gate and how to replace it with `shouldComponentUpdate() { return true; }` for in-place mutated props; using a local copy through a `file:` dependency.
- Store lifetime: an idempotent `dispose()` on every store, a lazily created protected `signal`
  (aborted on disposal), protected `after(ms, task)` timers that disposal cancels, and a
  `didDispose()` hook. After disposal `update`, `emitUpdate`, `watch`, `after` and resource
  `load`/`refresh`/`suspend` throw `Carburetor: store has been disposed` before any loader runs.
- `CarburetorScope.dispose()` disposes every instance the scope owns, in reverse order of first
  ownership, once each; `get`/`set`/`hydrate` throw afterwards. Token factories receive the scope
  (`carburetorToken((scope) => new Store(scope.get(dep)), name)`; `() => T` factories still work),
  and a dependency cycle throws with the chain of token names.
- Typed one-off store events: `Carburetor<T, TEvents>`, protected `emit(name, payload)` and public
  `on(name, listener)`; delivery is synchronous outside a transaction and after the outermost one
  inside it. Components subscribe with `this.useEvent(store, name, handler)` in `useEffects()`, hooks
  with `useCarburetorEvent` from `@react-carburetor/core/interop`. Events never touch data, history or
  persistence, and `dispose()` drops their listeners.
- Development diagnostics: `diagnostics.traceUpdates(listener)` reports each woken subscriber with
  the store and the written paths that matched its reads; `diagnostics.setWideReadThreshold(n)`
  opts into a warning, once per component and store, when a render reads more than `n` distinct
  paths of one store (off by default).
- `persist` options `version`, `migrate` and `prune`: versioned `{__carburetorVersion, data}` envelopes, sequential
  migrations validated when `persist` is called (raw legacy entries count as version 0), and pruning
  of keys the current shape no longer has. A newer stored version or a failed migration keeps the
  stored entry and stops that subscription's writes. Not combinable with `partitions`.
- Linter: `prefer-readonly-array-param` (H37, off by default) suggests `readonly T[]` /
  `ReadonlyArray<T>` for an array parameter the function never writes to or lets escape, with a fix.
- Linter: the five house-style rules `max-line-length`, `no-blank-line-after-tsdoc`,
  `no-parent-import` (with its fix), `require-tsdoc` and `tsdoc-blank-line-before-tags` run in the
  native binary and ship as opt-in `carburetor/*` rules (off by default), configured through
  `.carburetorrc.json` or `settings.carburetor.ruleOptions`; the bridge now hands native fixes to
  the host.
- Documentation: testing a store without React (fake timers, throttled delivery, `after`/`dispose`),
  transactions inside store methods, a `computed` field on a scoped store, module-level mutator
  objects, and subscriptions that follow what a render reads.
- Linter: `max-render-depth` (H35, warn) reports a render whose component tree nests deeper than `max` components (default 3); DOM tags and fragments nest without counting, attribute JSX and callbacks continue their owner's depth, and a nested component is its own render.
- Linter: `one-export-per-file` (H36, off by default) limits a file to one runtime-value export; type exports, `declare` forms, `.d.ts` files and re-export barrels stay unlimited.
- Linter plugin: `settings.carburetor.componentBases` / `storeBases` from the ESLint or oxlint config (or, without settings, the same keys of the project `.carburetorrc.json`) reach the native binary, so custom base classes act in the plugin as on the CLI. In the plugin an unreadable rc, invalid JSON, a non-object root or malformed base lists are errors, a missing rc means empty lists, and the rc's other keys are ignored there (the CLI validates the whole file).
- Linter: `componentBases` and `storeBases` in `.carburetorrc.json` add project-local base classes to every rule, and recognition follows same-file `extends` chains (named or anonymous classes); `ResourceCache` counts as a store base. The ESLint/oxlint bridge runs the binary with a neutral configuration and recognises the built-in names and same-file chains only.
- Native binary: `--stdin <path>` lints a buffer as the named file; the bridge uses it to lint unsaved editor text instead of mapping disk diagnostics onto it.
- A parity test pins the oxlint presets against the severity maps, and the oxlint preset turns `typescript/unbound-method` off.
- Performance gate for the lint binary: `lint-binary/scaling@2k|8k`.
- `update(mutate, ...args)` forwards the extra arguments to the mutator, so the mutator can be a module-level
  function without a closure; publication is still guaranteed when the mutator throws.
- `CarburetorScope.hydrate(state)` without a token list applies the payload lazily on the first `get(token)`;
  `hydrate(state, tokens)` stays eager.
- `useEffect(effect, deps)` is keyed by the stable `effect` function itself — a module-level function or a
  `@bind` method — instead of a name.
- `ScopedAntiHookComponent.scoped(token)`; `resolve` delegates to it.
- `new Carburetor(data, {scheduler})` as an options form, and the `UpdateThrottle` export as the preferred
  name (`ComponentUpdateThrottle` is kept).
- A development report when a `componentDidMount` override never calls `super.componentDidMount()`.
- `AntiHookComponent.suspendResource(source, ...args)` and the `resourceState(status, data?, error?)` helper,
  exported from the package.
- `persist` options `throttleMs` (bounds the write rate; the trailing write is guaranteed and the disposer
  flushes) and `partitions` (one storage key per top-level branch under `key.branch`, only dirty branches are
  rewritten, a fallback to the legacy whole-store key, and the first write seals the baseline). A failed
  partition write or removal is retried on the next notification and by the disposer; a failed restore is
  reported in development; with several partitions a rejected restore keeps all stored entries.

- `no-get-data-in-render` (H1) documents render-kind-specific messages and the Server Component
  exception, including line-level suppression guidance. The recommendation and owner scope clarify
  when function-hook reads or `AntiHookComponent#useCarburetor` apply.

- `carburetor/no-get-data-in-render` (H1) now extends its recognized render contract to classes extending `AntiHookComponent`.
- `carburetor/no-closure-in-update` reports inline `this.update` callbacks that capture surrounding member bindings or `this` in recognized store classes. Its advice is to write to `this.draft` and call `emitUpdate()`, preserving `try/finally` publication when mutation can throw. The registry now contains 27 rules.
- `carburetor/require-module-function` now supports `scope: "all"` (default) and "classes". Nested-function analysis is no longer limited to component callbacks: clean callbacks inside store methods, including `this.update(draft => ...)`, are reported under both scopes. Unknown scope values and option keys are configuration errors.
- `carburetor/no-function-in-render` now reports inline callbacks of synchronous array methods during render. Stable callback references remain unreported, and H31 yields to H29/H30 at the same diagnostic position.
- H30 JSON diagnostics include their class/module scope so JavaScript hosts can apply per-rule options while sharing one native run.
- Render allocation rules H21/H31 now cover JSX-returning function components and memo/forwardRef wrappers, with hook-free extraction advice.
- Add recommended warnings H33 `no-memo-over-store-read` and H34 `no-capturing-hook-selector` for store-hook interop.

### Breaking

- `IPersistOptions` is generic, `IPersistOptions<T>`, and `persist` takes the store's data type: `prune` as a function is `(saved: unknown, current: T, merge: (saved: unknown) => T) => T`, so `merge(saved)` and the result need no cast. `current` is the store's wire form, which is `T` only for stores that do not override `toJSON`. An options object annotated with the bare `IPersistOptions` that carries a `prune` function no longer passes to a typed `persist`; annotate it with the store's data type.
- **Breaking:** the repository-private `carburetor-internal` lint plugin is gone; its rules are the
  native opt-in `carburetor/*` house-style rules, so disable comments name `carburetor/<rule>`.
- **Breaking:** Class `useResource` returns a read-only view of the entry: assigning, defining or deleting a
  field on it throws TypeError for the built-in resource sources (the field-view facade); a custom
  `IResourceSource` without a `fieldView` hands out its plain view — readonly by type and contract, without
  runtime protection — and it subscribes only to the entry fields the reader actually reads.
- **Breaking:** Handle promises settle with the request that finally owns the key — a `load` displaced by a
  same-key `refresh` resolves with that refresh. `ResourceCarburetor` defaults `ttl: 30_000` and
  `maxEntries: 100`, and stale answers are swept from memory. The default resource key in development rejects
  non-JSON-safe arguments (Map/Set/Date/class instances/functions/symbols/bigint/NaN/Infinity/cycles) with a
  TypeError pointing at the `key` option, and `load`/`refresh` reject their promise instead of throwing
  synchronously. `ResourceCarburetor`'s `load`/`refresh` are prototype methods bound in the constructor, so a
  JavaScript subclass override of either works (`clear` is an own field and cannot be overridden
  that way); `ResourceCache`'s `load`/`refresh`/`clear` are all prototype methods.
  `ResourceCarburetor.suspend()` serves the stale answer and revalidates in the background.
- **Breaking:** Resource loader arguments are variadic with the signal last —
  `(...args: [...TArgs, AbortSignal]) => Promise<T>` — and `TArgs` is now a tuple:
  `ResourceCache<User, string>` becomes `ResourceCache<User, [id: string]>`, the `void` default
  becomes `[]`, and single-argument reads like `load(id)` are unchanged. A first loader parameter
  typed `unknown`/`any` is taken for the signal; use the explicit
  `new ResourceCarburetor<T, [unknown]>(...)`. Applies to `ResourceCarburetor`, `ResourceCache`,
  `IResourceSource`, `useResource`, `useResourceValue` and `createResourceReader`.
  Migration: wrap the old generic argument in brackets — `<T, X>` becomes `<T, [X]>`.
- **Breaking:** `ResourceCarburetor(loader, scheduler?)` takes an options object —
  `ResourceCarburetor(loader, {scheduler})`; new options `key` (custom answer identity),
  `ttl` and `maxEntries` (per-key answer memory, LRU-bounded).
- **Breaking:** `ResourceCarburetor.reload()` is removed; use `refresh(...args)`, passing the
  arguments explicitly.
- **Breaking:** `ResourceCache.forgetAll()` is removed; use `clear()`, which cancels every
  in-flight request and drops every entry in one publication. `forget(args)` is unchanged.
- **Breaking:** `IResourceSource`, `useResource` and `createResourceReader` are variadic:
  `resolve(...args)`/`load(...args)` and `useResource(source, ...args)` instead of a single `args`
  value. `useResourceValue` takes the arguments as an explicit tuple:
  `useResourceValue(source, [id], select)`.
- **Breaking:** `useResourceValue(source, args, select, isEqual?)` requires a synchronous selector and
  returns a detached readonly selection. A selector returning a Promise is rejected by the type.
  The two-argument hook and writable hook-result facade are removed; use caller-owned presentation
  overlays. Class `useResource` remains a separate API.
  Migration: pass a synchronous selector as the third argument and keep presentation overlays in the caller.
- **Breaking:** `IResourceData` (and `IResourceEntry`, `IResourceView`, `IResourceSnapshot`) gains four
  required boolean fields, `isIdle`, `isPending`, `isSuccess`, `isError`. Objects built by hand — a
  custom `IResourceSource`'s state, test literals — must set them; exactly one is true, matching
  `status`. Restored payloads are unaffected: the flags are recomputed from `status`.

### Changed

- `engines.node` is `>=24.0.0` (was `>=14.6.0`), on `@react-carburetor/core` and `carburetor-lint`. The old floor was never exercised and was false for the ES module build, which cannot load on Node before 14.13 (it imports React's named exports). CI now installs the packed package on Node 24.0.0, the newest 24 and the newest Node release, as CommonJS and ESM, development and production builds.
- Resources use the runtime's `AbortController` directly. The stand-in signal for runtimes without one is removed: the library already requires `WeakRef`, and every runtime that has it (Node 24, current browsers, Deno, Bun) also has `AbortController`.
- The Release workflow starts the full-tier CI run for the release commit when there is none and waits for it, requires a changelog section for the version, derives the platform list from the launcher's `optionalDependencies`, and verifies the published packages from the registry.
- Native builds use `--locked` everywhere, and the shipped binaries are built with a pinned toolchain (`RUST_VERSION` in `native-packages.yml`).
- Development diagnostics no longer test `typeof process`; they depend on the literal `process.env.NODE_ENV` expression that bundlers substitute, so they now run in browser bundles. Without a bundler, set `globalThis.process = {env: {NODE_ENV: 'production'}}` before importing the library (dynamic `import()`); a missing `process` global is now a ReferenceError instead of silently disabling diagnostics.
- Benchmarks: entries whose gates are all deterministic counters are sampled once (`--counter-runs`), timing and memory entries keep at least three samples; Performance validation compares against `90829af` with its own pre-fix reference for the round-44 calibration (`gainsBaseline`), reports the 20 slowest entries and warns when a phase exceeds its budget.
- Linter: every walk-based rule runs in one shared traversal; the nested-function capture and class-dependency facts of `require-module-function` / `require-method-for-closure` come from one bottom-up pass, and a member's analysis is shared between the rules.
- Reading a `Date` through a draft no longer publishes a write; the read is checked by time at the next publication and dropped when unchanged.
- Diff overflow is decided in one counting pass, and the write log evicts its oldest entries in batches instead of one by one (`diff46`, `writelog39`).
- A re-render whose reads match the committed set adopts that set instead of building a new one (`readset46`).
- Appending, truncating or re-keying a selection's source patches the selection structurally from the write log (`selection46`).
- Computed fan-in skips the pull probe for leaves whose proven version has not moved (`computed46`).
- Replacing a value with a native object refreshes the native alias index; an ordinary `Date` keeps the cheap path.
- Fewer allocations on hot paths: the update wave drains through two reused maps, subscriber and resource-cache scans avoid temporary arrays.
- History folds a publication against an index of pending patches by path: O(P·D) per publication instead of O(P²·D) once an owned object target is pending (`history45/fold-scan`).
- With a history attached, deleting a non-last dictionary key keeps the entry patch-shaped with an ordered undo plan instead of a full-state snapshot, and the delete path probes the key order in amortized O(1) per delete (`history45/delete-keys`).
- Positional array methods (`splice`, `fill`, `copyWithin`) attribute and compare only the affected index window; the whole-array snapshot copy remains. Explicit `undefined` index arguments and arguments that coerce through `valueOf` follow the native semantics exactly.
- Diff overflow no longer captures an `Error` stack, and key unions are built without spreads.
- The H6 advice points at `this.update(mutate, ...args)`.
- The bridge maps native positions correctly after astral characters and clamps them to the buffer.
- The lint binary shares one semantic pass across 11 rules (6 before), prefilters rules by marker groups and resolves positions through a line table; diagnostics are unchanged.
- Completing a read set prunes branch markers through one owner slice per path and a once-built fallback prefix set, keeping sibling-heavy read sets linear; wake semantics are unchanged.
- Flat `connectSelection` wakes verify through the one-level flat walk before the full reconcile; selection reconcile resolves one raw target per member and drops per-key lookup objects.
- Computed `track()` reuses each source's recorder and encoded id per slot.
- Read-proxy descriptor probes build paths only for trackable values; flat selection copies assign plain default descriptors; patch planning hoists root-prefix concatenation and merges read sets without spreads.
- H32 advice `no-closure-in-update` now points at the module-level mutator form of `update`.
- `@bind` picks up a subclass override and throws on `#private` methods.
- `ResourceCache.refresh()` always restarts an in-flight request of the key, and the previous handle promise
  settles with the new request's outcome.
- Resource examples use the minimal loader form without `signal.aborted`; the docs state that handle promises
  resolve on loader failure and reject with `AbortError` only when displaced before start.
- The render allocation rules index closure candidates once per file and walk only the queried subtree instead of scanning
  the whole semantic node list per candidate; the round_four_scale probe (2000 capture-free handlers, debug profile)
  dropped from ~822 ms to ~71 ms.
- The registry builds one shared semantic pass for the handler/function/memo/selector rules alongside the
  allocation rules, and `no-memo-over-store-read` checks its candidates in a single walk with deferred
  store-set matching.
- Resource settlement stays consistent when describing a rejection throws: the cache entry or slot becomes a safe
  `Error` state instead of staying `Loading` without a request. Explicit `load()` still rejects with the description
  error and the raw rejection stays in `getFailure`/`getLastError`.
- `no-react-hooks-in-components` no longer treats a named `export default function useX` as a component, and a slot `load()`
  whose rejection description restores another root still rejects with the description error.
- Hosted performance validation treats pure timing comparisons as informational (byte-identical A/A noise reached
  1.85x on the runner); mechanism, behavior and calibration contracts still block. `Timing attribution` is informational too: A/B flags above
  the run's A/A ceiling are annotated and summarized, and only crashes fail it (the flagged one-shot 1-3 ms
  measurements showed steady-state parity in a separate 1000-hit probe, so they are not treated as regressions).
- Review reports of rounds 6-44 moved to `docs/reviews/`.
- Add the optional supplied `no-hooks` lint preset for Oxlint and ESLint, backed by the native
  `no-react-hooks-in-components` rule. React import/require aliases are resolved without confusing
  local shadows or instance read APIs; the recommended preset keeps the rule off. The policy does
  not claim zero render allocations or zero GC.
- Round 44: supported null/Object-prototype arrays retain their shallow-spine prototype and deliver
  graph updates. Error-description reentry cannot overwrite a newer resource settlement.
- The shared fresh-hit completion Promise of Round 44 (R44-R-02) is reverted: hosted one-shot A/B
  timings of the hit path flagged it and it had no measured whole-operation gain; each hit returns its own Promise again.
- Stopped class selections release obsolete attempt ownership; computed-hook snapshot envelopes
  use weak global ownership while active consumers keep stable snapshots.
- Flattened Computed captures reuse trusted immutable native snapshots and skip repeated dictionaries;
  direct captures reuse their existing key lists instead of copying leaf metadata into a new array.
  Observed recomputations skip unused baseline enumeration; opaque history batches release unused
  endpoints, and scalar replay avoids graph comparison ledgers.
- 281 permanent R44 benchmark entries join the common runner; all 471 preceding contracts remain
  in force (two files carry recorded amendments in perf/ci/contract/gate-amendments.json). Work/collectibility guards are separate from whole-operation timing.
- Move complete validation to GitHub Actions: ordinary CI also accepts `ci/**` branches and saves
  actual browser/packed-lint proofs. A separate hosted performance workflow retains all gate results,
  exact baseline mechanism negatives and alternating A/B samples without local heavy execution.

- Round 43: selection content gates consistently use SameValue, delivering signed-zero changes
  and suppressing cancelled NaN edits without changing Map/Set key or member semantics.
- Unobserved Computed equality acceptance rolls back value, revision and freshness on failure,
  including reentrant reads. Borrowed merged captures scan one identical group once; successful
  observed equal migrations advance dependency checkpoints without deliveries or value changes.
- Scalar-only history batches skip impossible owned-target folding searches. Native alias answers
  use root-first weak ownership, preserving topology generations, hidden aliases and getter avoidance.
- Closed class render routes release transient attempts while keeping cached views and legitimate
  committed ownership. Bound recorders retain this isolation after production minification.
  Store hooks use passive server effects and retain both client layout reconciliation boundaries.
- Resource cancellation releases the eviction skip hint only for a surviving unretained request.
  Object key memoization no longer strongly owns argument graphs; canonical keys and development
  mutation diagnostics remain. No new cleanup, retry or query API is required.
- 175 permanent R43 benchmark entries join the common runner alongside all 296 original entries.
  Instrumented work and bounded collectibility controls remain separate from completed-operation timing.
- React 18 error-boundary fixtures capture diagnostics without nested console spies and recognize
  the boundary's public component stack; unrelated diagnostics still fail instead of being suppressed.

- Round 42: class selections retain committed ownership through suspended transitions.
  Merged Computed captures preserve every leaf pair, build shared fan-in parts linearly,
  and apply custom equality to a legitimate `undefined` baseline.
- Automatic resource readers recover superseded committed demand and own both promise
  terminal branches without hiding unexpected errors. Class multi-entry loading starts
  before dependency adoption, preserving the existing one-render cold default contract.
- Outside-only dictionary selections skip unused enumeration; subscriber matching deduplicates
  repeated ancestor buckets with lazy match-local backfill, without exact-only metadata.
  Forty-three permanent R42 benchmark entries join the common runner; original contracts remain.

- React 18 resource SSR uses a server-safe commit effect, while client publication still runs in the
  layout phase. Hydration checks render on real Node without DOM globals before attaching in JSDOM.
- The native module-function rule reserves only public/protected component override names; former
  symbol-private engine names are ordinary consumer helpers. Source-text whitelist pins are removed.

- Round 41: Computed engine state/callbacks are symbol-keyed so domain subclass fields do not
  corrupt identity or delivery; last release clears observer-only announcements and strong recorder
  filing. Persistent recorders are created outside recompute-local closure scopes.
- Computed dependency attachment marks fresh membership directly instead of scanning an array:
  500/1000/2000-source seven-switch controls remove 880250/3510500/14021000 comparisons while
  retaining values, ordered rollback and zero retained-edge subscription churn.
- Resource selector observations reuse completed reads through memo bailouts. The equivalent
  stable-DOM 1000-parent-render control reduces extra child renders 1000→0, accessor definitions
  8000→0 and WeakMap constructions 1000→0; inline selectors still reevaluate.
- Resource field factories share their implementation and capture explicit resolutions. Internal
  view/resolution ownership releases obsolete payloads on removal/replacement/settlement. Direct-flat
  selections avoid the graph-only footprint Set. Twelve permanent R41 entries join the common suite;
  all 253 entries pass three samples with the original 241 gate contracts unchanged.

- Round 40, each item a gated scenario under `perf/` (`subclass40`, `readset40`, `iterate40`, `cache40`,
  `resource40`) that fails on the build before it:
  - Engine state no longer sits in subclass-visible fields (R40-01). `Carburetor`, `ResourceCache`,
    `ResourceCarburetor` and `AntiHookComponent` keep it under module-private symbol keys, so a subclass that
    declares `version`, `uid`, `writes`, `scheduler` and the like (a server document version, a domain id, a
    component's `uid = this.props.userId`) no longer corrupts delivery: a computed over such a store stopped
    updating after the second save, two stores with one `uid` merged into one dependency, and the first of two
    components with one `uid` stopped re-rendering. The protected surface is the documented contract
    (`update`, `draft`, `emitUpdate`, `emitSoon`, `preEmit`, `didSetData`, `markAllChanged`, and a read-only
    `data` getter); instances list none of the engine's former 23 + 17 + 3 + 11 own names. `preEmit` now
    receives the paths the emit recorded, so a subclass no longer reads `this.writes`; an override that
    declares no parameter keeps working. Cost: a bare scalar write with no consumer measured about 5–9 % slower
    (30–60 ns on 0.65–0.75 µs, ranges overlap), one with a precise subscriber 1–5 %.
  - A read set no longer files branch markers that its own deeper reads already imply (R40-02): a hook row
    files 1 path instead of 3, a class row 2 instead of 5, the README's `activeCount` over 1 000 items 1 001
    instead of 2 002. Which writes wake a reader is unchanged (differential test: 0 mismatches). Subscribing
    and releasing 5 000 hook rows: `exact` index entries 10 001 → 5 000, index map operations 80 000 → 30 000,
    28.5 → 21.1 ms.
  - `map`, `filter`, `forEach`, `some`, `every`, `find`, `findIndex` and `reduce` on a plain array read
    through a view make one handler call per element instead of two and record the same paths (R40-03).
    Per element over 5 000: `ids.map` 0.48 → 0.20 µs, `rows.filter` 0.83 → 0.59 µs, `rows.map(r => r.title)`
    0.79 → 0.50 µs; the render-time part of a parent re-render 3.7 → 2.2 ms. Subclasses of `Array`, own
    overrides and `indexOf`/`includes` stay on the trap path.
  - A resource-cache settle writes its entry fields through one entry reference (R40-05): write-proxy traps
    per publication 21 → 9 (success) and 12 → 6 (failure), same paths in the same order. The whole settle
    publication is dominated by other work and measured within noise (about 60 µs).
  - Native history distinguishes a branch replacement's scalar diff from an in-place scalar edit:
    undo/redo of a replaced plain Map key preserves the before/after alias topology instead of replaying
    an incomplete leaf diff. Packed mixed-format consumer helpers use public `resolve(args).key`.

- Round 39 performance work, each item a gated scenario under `perf/` (`writelog39`, `history39`, `alias39`,
  `diff39`, `resource39`; correctness controls are marked `improvement: 'control'`) that fails on the build
  before it:
  - A live-list selection stays patched from the write log after unrelated publications (R39-01): the
    raw-target proof accumulates per write instead of over a two-publication window (1024 unique pairs per
    publication, 2048 accumulated, held by strong reference until the next full walk; an overflow, an
    unattributed write or a wildcard costs one full walk, then patching resumes), and `pathsSince` no longer
    scans the whole history. One field edit at 10 000 rows after two or more unrelated publications: 80 009 → 3
    tracked paths read (`watch`, hook), 80 010 → 4 (class `connectSelection`); about 200 ms → 0.06–0.19 ms.
  - Proofs are recorded only while a `watch`, `useCarburetorValue` or `connectSelection` with an object
    selection owns them (R39-04). The last release clears pending and accumulated targets and recent paths; a
    later owner starts at the current version, so an older baseline falls back to one full walk. The
    `trackrelease39` gates cover all three routes: after disposal, 1000 writes construct 0 Maps and 2000 Sets
    versus 1000 Maps and 3000 Sets on the baseline. A store that never had a consumer constructs 3 Maps instead
    of 1002 and 1998 Sets instead of 2997 per 1000 updates; scalar write 1496 → 1219 ns, precise-subscriber
    write 3510 → 3459 ns.
  - One `Date`, `Map` or `Set` anywhere in the state no longer turns every history step into a full snapshot
    (R39-02): a primitive write on a plain path stays a patch entry, and undo/redo apply O(patches) through
    the draft. Steps that replace, mutate or read a native through `draft` still use owned graphs. 10 000
    rows with one `Date`: write 25–27 ms → 0.02 ms, undo 48–61 ms → 0.02 ms, 627 KB → 2 KB retained per entry.
    An undo/redo attempt belongs to its own history, so a nested undo from a subscriber leaves the outer
    cursor intact; the baseline advances before subscribers are notified.
  - A native leaf read after a topology write (a `Date`, or a class instance holding a plain object, as
    dayjs does) updates the native-alias ownership index for the changed subtree instead of rebuilding it for
    the whole store (R39-03); ambiguous cases still invalidate it whole. `getOwnPropertyDescriptor` calls for
    one read: 3007 / 30 007 / 150 007 → 3 at 1k / 10k / 50k rows. The README's "refreshed only by a
    topological write" contract is unchanged.
  - `draft.rows = draft.rows.filter(...)` and similar reassignments align by element identity (R39-05): a row
    that is the same raw object at another index records the index path, as `splice` does, instead of
    diffing shifted rows field by field and collapsing to `rows`. Removing the middle row of 10 000 records
    5002 index paths instead of 1 and wakes 64 of 200 subscribers instead of 200; inserts, moves and swaps
    likewise. Genuinely new row objects stay leaf-precise and round 36's thresholds are unchanged. Repeated or
    cyclic references in an array become an opaque history snapshot; restore keeps the array's prototype.
    Plain aliases across branches (`{rows: [a, b], selected: a}`) remain outside the contract: undo can
    still separate them, as before.
  - `useResource` subscribes to the entry fields a reader actually reads instead of the whole entry
    (R39-07). A reader showing only `data.name` renders 2 times on mount and on an equal refresh after
    `invalidateAll()` (was 3 and 3); all 50 of 50 mounted readers still refetch after `invalidate`/
    `invalidateAll`, and a pending entry removed under a mounted reader (`forget`, `restore`) is reloaded. `refreshing`/`status` readers keep their indicator renders; a custom `IResourceSource`
    without a field view keeps the whole-entry subscription; `getEntry()` and `resolve().view` remain plain
    copies. (superseded: see "Public contract at first release").
- **Documentation (R39-06):** history supports the `Carburetor` family (`Carburetor`, `ResourceCarburetor`,
  `ResourceCache` and their subclasses); a store with a different wire form overrides `captureHistory(own)`.
  `attachPatchListener`, `IPatchSource` and `IPatchObserver` are documented as the engine's internal
  protocol with no stability guarantee; custom history sources are not supported. No code or types changed.
- R38 cyclic selections retain equal snapshots without false callbacks or renders. Version-covered,
  bounded mutation-target proofs skip disjoint graph walks without hiding external aliases,
  transaction history, or opaque effects; expired proofs preserve ordinary sparse patch history.
- Scalar and flat selection transitions release obsolete copy ledgers. Flat primitive objects,
  tuples and sparse arrays avoid graph collections; primitive class getters allocate no copy ledger.
- **Type contract:** `watch`, `useCarburetorValue`, `connectSelection`, and comparator arguments are
  borrowed readonly values. Standard Map/Set mutators and Date setters are excluded; Date fields
  remain recursively readonly. No runtime freeze is added; editable tooling snapshots are unchanged.
- Native reads remain precise: size/key consumers do not subscribe to every member. Whole-graph
  selection capture records the aliases it needs separately.
- Eight R38 performance/control entries are part of the unfiltered `npm run bench` suite, including
  large sparse batches, 5000-publication lifecycle cost and actual native-read render precision.

### Added

- Resource state carries derived boolean flags `isIdle`, `isPending`, `isSuccess`, `isError`
  alongside `status`, which stays authoritative; exactly one flag is true. They are stored fields,
  so they work in `getData()`, selectors, copies and serialized payloads, and subscriptions track
  them per field: a reader of only `isError` does not re-render on `Pending → Success`. A status
  change writes only the two flags that flip. `restore()`, `fromJSON()`, cache hydration, `persist`
  and history derive the flags from `status` and ignore stored values.
- `carburetor/no-function-in-render` (H31, `warn` in recommended): a function created in a
  component's render for a DOM-element attribute (arrow, function expression, `.bind(...)`,
  `ref={el => ...}`, including per-item handlers inside `map`/`filter`/... callbacks) or as a
  render-body local reports a new function object per render; declare a method with `@bind` or move
  a per-item handler into a child component that receives the id. Component props stay with
  `no-handler-created-in-render`; the two rules never report the same attribute. A function in
  either branch of a conditional or logical expression counts, and a type-wrapped array callback is
  seen through. Where `require-method-for-closure` or `require-module-function` reports the same
  function, their more specific advice is the one shown.
- `docs/examples/`: a self-contained, type-checked example for every public export of
  `@react-carburetor/core`, `@react-carburetor/core/interop` and `@react-carburetor/core/lint`, grouped by area, with a
  guide to choosing an API; `docs/adopting.md` and `docs/faq.md`. A test fails when an export has no
  marked example, and the fast CI tier runs it for documentation changes.
- `npm run check:examples` typechecks documentation blocks marked with `<!-- example:compile -->`,
  reports errors against the document's own lines, and gates documentation changes in CI.
- `useResourceValue(source, args, select, isEqual?)` in `@react-carburetor/core/interop` (R40-04, selector form since R41): the hooks
  counterpart of the class `useResource`, with a subscription to only the fields the selector reads, a stale entry
  loaded after commit (never during render), and re-arming after an invalidated refresh. Both readers share one
  decision module.
- Expanded `perf/` coverage for rounds 6–38 with mechanism counters and baseline builds;
  [the coverage audit](docs/reviews/perf-coverage-audit-2026-10-08.md#resolution--protection-plan-2026-10-08)
  records the few optimizations that no counter can separate on the available builds rather than claiming every optimization is covered.
- `npm run bench`: a performance gate suite (`perf/`). Most performance improvements of rounds 6-37 are a
  scenario measured on the built output with gates on the mechanism it removed (exact counters, same-run
  ratios, size scale, generous ceilings), validated to fail on the build before its fix. The ones guarded
  only by unit tests, time ratios or heap ceilings are listed in `docs/reviews/perf-coverage-audit-2026-10-08.md`.
  `--against <ref>` also compares timings with a build of that ref; `--lint-gates` checks the manifest.
  See `perf/README.md`. The legacy benchmarks under `benchmarks/` and `scripts/benchmarks/` were migrated
  into it and removed, except `benchmarks/state/unpublishedDraftCheck.mjs` (needs a development build).
  Restore-one-leaf gates use exact changed-row wrapping with a positive control and correctness
  checks; restore/snapshot timings remain reports, without unrelated-operation ratio ceilings.
  Alias iteration timings warm and alternate checksum-checked batches, normalized per traversal,
  instead of sampling single cold traversals; the existing ratio limit is unchanged.
- Public `IReadableCarburetor<T>`: read/subscription capabilities accepted by hooks, class read APIs
  and computed readers, without requiring mutation or inspectable tooling methods.
- `ResourceCache` option `keyCacheSize`: a finite primitive key/path memo budget (default4096,
  zero disables). The LRU evicts one record rather than clearing the working set; records include
  link metadata, so the budget is not measured in bytes.

- `persist(store, {coalesce: true})`: one `JSON.stringify` per microtask instead of one per write
  (0.94–1.44 ms per keystroke at 4000 items). On by default since round 33; `coalesce: false`
  writes on every notification, so with the default immediate delivery a write lands in storage before
  the call that caused it returns (a deferring scheduler or a transaction delays it). The disposer
  flushes a pending write.

- `computed(body, {equals})`: a comparator that judges a recomputed result by content, so a
  body that builds a new array or object (`filter`, `map`, a literal) re-renders nobody when the
  content is unchanged. It runs only when the reference changed; an exotic result mutated in
  place still announces. `{equals: shallowEqual}` covers arrays of ids.
- A development diagnostic when a component renders through a computed's live result without
  subscribing to it — the result reached it through props. README: "Derived lists".
- `"use client"` on the modules that touch React's client API — the `AntiHookComponent` chain,
  `ScopedAntiHookComponent`, `CarburetorContext`, `CarburetorProvider` and both interop hooks — in
  all four builds, so a React Server Component can import the package without evaluating
  `createContext`/`React.Component` against `react-server`. Stores, caches, scopes and tooling stay
  directive-free and importable on the server. The production builds keep directives through the
  minifier, and the CJS builds no longer emit the unused `import.meta.url` shim, which was placed
  ahead of the directive. The consumer matrix builds a Next.js App Router app with Turbopack and
  webpack. See `docs/react-compatibility.md`.
- `@types/react` is now an optional peer dependency (`^18.0.0 || ^19.0.0`): a TypeScript
  consumer sees a warning on a real version mismatch, a plain-JS consumer sees nothing.
- A consumer matrix (`npm run test:consumers`) packs the library and installs it into fresh npm
  and pnpm projects across React 18/19 and ESM/CJS, typechecking and rendering a fixture
  against each; a CI job runs it on every push. See `docs/react-compatibility.md`. (superseded: the matrix now runs in the full tier `ci.yml` — nightly, on demand and before a release — see `docs/testing-tiers.md`.)
- `AntiHookComponent.connect(source)`: a persistent view of a carburetor, built once (a field
  initializer is the intended call site) and read directly in render, instead of a fresh
  read-tracking proxy on every `useCarburetor` call. `source` is a carburetor or a function
  resolving one, so a prop swap re-points the connection; `setData`/`restore` keep the same
  returned view live across a whole-data replacement. Reads are still tracked field by field
  every render, so a conditional branch reading a different field still narrows or widens the
  subscription correctly — only the object identity and its underlying proxy are reused.
- `AntiHookComponent.connectSelection(source, select)`: the supported way to hand connected data to
  a child gated by shallow props comparison. Declared once like `connect` and called in render; the
  selector's reads subscribe the owner, and its plain objects/arrays and ordinary Map/Set/Date values
  are detached with descriptors and aliases intact. Plain selection content is compared recursively;
  opaque custom instances remain live and conservatively changed. Safely copied plain views do not
  warn; a live opaque facade escaping into the selection is reported in development. (superseded: see "Public contract at first release").
- `Carburetor.update(mutate)`: mutates through `draft` and publishes in one step, so a write
  cannot be left unpublished. A draft write that never reaches `emitUpdate` is reported in
  development, and `emitSoon()` covers the case where notifying immediately is unsafe.
- Per-effect cleanup: `useEffect(name, callBack, deps)` takes a dependency array and treats the
  callback's return value as that effect's cleanup, run before the effect re-runs and on unmount.
- A props/state gate on `AntiHookComponent`: a parent re-render no longer cascades into children
  whose props did not change, the bail-out `React.memo` gives function components. Exported
  `shallowEqual` is the comparator.
- `CarburetorScope.dehydrate()` / `hydrate(state, tokens)`: the server serializes every store the
  scope created and the client starts from the same data.
- `SubscriberIndex`: read paths and their ancestors are indexed, so a write looks up the
  subscribers it concerns instead of scanning all of them.
- `ResourceCache`: many async answers keyed by the arguments that produced them, with a lifetime per
  entry, request deduplication, abort, explicit invalidation and a bound on how many are kept. Reads
  are path-precise, so one entry answering does not re-render a component reading another. A failed
  refresh keeps the last good answer instead of replacing it with an error, and refreshing an entry
  that has data does not flash `Pending` over it. `AntiHookComponent.useResource` subscribes a
  component to one entry and refetches a stale one after the commit rather than during render;
  `suspend(args)` works per entry. Keys are escaped, because an unescaped one containing the path
  separator made two unrelated entries wake each other — see `docs/promise-cache.md`.
- `@bind`: a standard (Stage 3) decorator that binds a method once per instance. The method
  stays on the prototype, so `super` and overriding keep working — unlike an arrow class
  property — and the reference stays stable across renders, which is what the props gate needs:
  a handler built in render makes a child's props compare as changed every time. Requires no
  `experimentalDecorators`.
- `@react-carburetor/core/lint`: 24 lint rules for the ways consumer code can go wrong silently — a write
  that reaches no subscriber, a component reading state it never subscribed to, an effect whose
  cleanup is dropped, a computed that never invalidates, an allocation rebuilt for nothing. One
  plugin serves both hosts, since oxlint's JS plugin API is ESLint's: oxlint consumers add one
  `extends` line pointing at the shipped `recommended.oxlintrc.json`, ESLint v9 consumers spread
  `carburetor.configs.recommended` into a flat config. (superseded: see "Public contract at first release").
- `require-method-for-closure` and `require-module-function`: two `warn` rules for avoidable
  allocations in component classes — a closure inside a member that only the class could supply,
  rebuilt on every call of the member, and a closure or member that uses nothing from the class and
  belongs at module level. Eligible `#private` method and arrow-field reports from
  `require-module-function` carry an autofix (`--fix`) that moves the function above the class and
  rewrites `this.#name` references. Public/protected members, overloads, function-expression fields,
  explicit `this` parameters, and unsafe-to-rewrite references are report-only; closure reports and
  `require-method-for-closure` have none, because callback parameter annotations cannot be inferred.
- A native Rust port of all 24 rules (`native/`), and the JavaScript plugin rewritten into a thin
  bridge that calls it: the whole set of rules now has one implementation, not a JavaScript one and
  a native one kept in sync by hand. An earlier 22-rule benchmark recorded 20 ms for the native
  pass versus 270 ms for the JavaScript rule layer; current 24-rule timings are in `native/README.md`.
  The bridge spawns the binary exactly once per lint run and shares that one result across every rule
  and every file,
  including under ESLint's `--concurrency`, where several worker threads coordinate through a lock
  file in the OS temp directory rather than each spawning their own copy. Every rule keeps
  reporting through the host it always did — suppression comments, editor diagnostics and per-rule
  severity all still work, because the bridge only tells a rule which of its own findings exist; it
  never decides whether or how loudly to report them. A conformance suite runs both the native
  binary and the (now retired) reference behaviour over one shared fixture corpus and requires
  identical output, file by file, line by line, rule by rule. (superseded: see "Public contract at first release").
- House style rules in the unpublished plugin, on for the whole repository: `max-line-length`
  (120 columns, a tab counted to its tab stop), `require-tsdoc`, `no-blank-line-after-tsdoc` and
  `tsdoc-blank-line-before-tags` (exactly one blank line between a description and its first
  block tag), the last two fixing themselves under `oxlint --fix`. `max-line-length` ignores string literals by default,
  because the demo's long lines are Tailwind class lists that are worse wrapped, and
  `require-tsdoc` measures only the summary paragraph, so the rationale below it stays free to be
  as long as it needs to be. Every function, method and function-valued property in the library,
  the demo and the plugins now carries a doc comment.
- `native/`: the configuration, suppression and output layer of the native linter. A
  `.carburetorrc.json` with per-rule severities and ignore patterns, whose defaults mirror
  `plugin/src/recommended.mts` — a test compares the two tables, since one product with two
  strictness levels would be two products. `carburetor-disable[-next-line]` directives, and
  oxlint's spellings honoured identically so one comment silences a rule in both linters. Human
  and `--format=json` output, and exit codes that distinguish "problems found" (1) from "the
  linter itself failed" (2). A rule set to `off` never runs rather than being filtered out
  afterwards.
- `carburetor-lint --fix` / `--fix-dry-run`: a rule may attach a fix to a diagnostic, which `--fix`
  applies and `--fix-dry-run` previews as a diff without writing. Two fixes overlapping in one file
  keep whichever starts first and leave the other for a later pass, and the file is re-parsed and
  re-checked after every change (up to ten passes) so a fix that does not resolve its own violation
  cannot hang the tool, and one that would leave the file unable to parse is discarded rather than
  published. Writing goes through a temporary file and a single rename, so a process killed
  mid-write leaves the original untouched. `no-lifecycle-class-property` is the first rule with a
  fix: a plain `name = () => body` property becomes `name() body`, carrying over whatever
  accessibility, `override`, `async`, generics or return type the arrow already had.
- `docs/hazards.md`: the catalogue behind those rules — for each hazard, the code that triggers it,
  why it is silent at runtime, the supported form, what the rule matches on, and where it can produce
  a false positive.
- `diagnostics` / `Diagnostics`: development-only warnings with an explicit on/off switch.
- `perf/scenarios/subscribe/match-precision.mjs`, run against the built output and kept out of the test suite.
- Pre-stripped production outputs (`dist/esm-prod`, `dist/cjs-prod`) selected by the `production`
  condition in `exports`, for toolchains that do not substitute `NODE_ENV` themselves.

- `computed(body)`: a memoized derived value that tracks the paths its body reads, recomputes
  only when one of them is written, and wakes subscribers only when the result changed.
  `AntiHookComponent.useComputed` subscribes a component to the value rather than its inputs.
- `transaction(body)`: writes made inside it are delivered as one update per carburetor,
  however many stores were touched.
- `snapshot()` / `restore()` and a type-erased `toJSON()` / `fromJSON()` bridge, plus
  `watch(paths, callback)` for subscribing outside React. (superseded: see "Public contract at first release").
- `ResourceCarburetor`: async state with an explicit status, request deduplication, abort via
  `AbortSignal`, a serializable error message and `suspend()` for Suspense — class components
  do suspend on a thrown promise, which the test suite pins down.
- Per-request stores: `CarburetorScope`, `carburetorToken`, `CarburetorProvider` and
  `ScopedAntiHookComponent`, which resolves its carburetors through `contextType`, so server
  rendering no longer has to rely on module singletons.
- Tooling: `connectDevTools` (Redux DevTools protocol with time travel, injectable connector),
  `persist` (injectable storage), `CarburetorHistory` (undo/redo over snapshots) and
  `waitForUpdate` for tests.
- Optional `@react-carburetor/core/interop` entry point with `useCarburetorValue` and
  `useComputedValue`, for embedding a carburetor into a hooks-based subtree. Built on
  `useSyncExternalStore`, and it derives the subscription from the selector's read paths.
- ESM output alongside CommonJS, with an `exports` map carrying per-condition types.

- Path-level tracking: `useCarburetor` returns tracked data, and a component subscribes to
  exactly the fields it read. `emitUpdate` wakes only the subscribers whose read paths
  intersect the written ones.
- `draft` write proxy on `Carburetor`, which records changed paths. Writes of an unchanged
  value record nothing and wake nobody.
- `IUpdateScheduler` with two policies: `SyncUpdateScheduler` (default, immediate delivery)
  and `ComponentUpdateThrottle(ms)` for streaming sources. The scheduler is chosen per
  carburetor instead of being global.
- `Carburetor.getVersion()`, used by components to detect a write that landed between render
  and commit.
- Dual licensing under MIT OR Apache-2.0.

### Changed

- Round 36 performance work, each item a gated scenario under `perf/` (`drift36`, `replace36`,
  `selection36`) that fails on the build before it:
  - A selection that returns a live list is patched from the write log instead of walked whole
    (`useCarburetorValue`, `watch`, class `connectSelection`). One related one-field write under a hook at
    10 000 rows: 67 ms → 0.75 ms; at 50 000 rows: 412 ms → 0.9 ms; tracked paths read per write: 60 005 → 3.
    A class parent render with no write reads 1 path instead of 10 005 and keeps its filed read set.
    The full walk remains the fallback (key-set or length change, a write to the list itself or an ancestor,
    a write-log reset, shared references).
  - `connectSelection` gates at notification time: a write to what it read re-runs the selector against the
    committed props and state, and the owner re-renders only if the snapshot or its read set moved. Moving a
    shared selection over 2 000 rows re-renders 2 rows instead of 2 000.
  - List members are matched by their own object where the owner keeps the previous pass, so inserting at the
    top of a `React.memo` list re-renders the new row (1 instead of 2 001) and moving a row re-renders none.
  - The drift answer is exact in both directions for a filed read set: a related write and a write-log reset no
    longer fall back to the O(read set) walk (21 consultations → 0 at 10 000 rows; 1 recompute → 0 after a reset).
  - With history attached, `setData`, `restore` and `fromJSON` record leaf patches (up to 1 000, then one
    opaque entry) instead of a whole-state snapshot: 638 KB → 13 KB per entry and undo 56 ms → 1.5 ms for a
    one-leaf `setData` at 10 000 rows.
  - The 2 000-path diff threshold is relative: it collapses only when more than 2 000 leaves, and more than half
    of the leaves of the replaced branch, changed, and a root never collapses to the wildcard. Changing 2 010 of
    10 000 rows re-renders 2 010 rows (was 10 000, plus two unrelated renders and a recompute).
  - The default props gate (`shallowEqual`) allocates nothing per comparison.
- README: the derived-values paragraph, the undo/redo caveat and "Replacements are diffed" describe the above.

- Consumers of the store's drift answer keep the read set the store filed for their subscription
  (round 34): a computed after a recompute that keeps its read set, a computed reading one store both
  directly and through another computed, and a `useCarburetorValue` list after a related edit no longer
  fall back to the O(read set) write-log walk. Reading an observed computed after an unrelated write
  at 10 000 rows: 6–12 ms → ~0.001 ms; a hook list re-render after a related edit: 18–26 ms →
  ~0.07 ms. One shared `sameReads` replaces three copies; a merged fan-in leaf keeps its constituent
  filed sets (internal `ILeafVersion.parts`).
- Undo/redo of a plain patches entry on the base store replays through the draft in O(patches)
  instead of copying the baseline and diffing the whole state (round 34): one-field undo at 10 000 rows
  ~90–125 ms → ~0.02–0.04 ms, at 50 000 rows ~0.6–0.8 s → ~0.03 ms. Snapshot entries and stores that
  override `restore()` (`ResourceCache`, `ResourceCarburetor`) keep the previous path. Internal
  `Symbol.for('react-carburetor/v1/store-replay-patches')` protocol; no public API.
- `restore()` proves unchanged branches equal in one raw pass and wraps only the path to a real
  difference in the draft (round 34): a one-leaf restore at 10 000 rows ~35–86 ms → ~9–20 ms.
- A changed selection is reconciled against the previous snapshot in one walk (round 34): unchanged
  subtrees keep their identity in `useCarburetorValue`, `connectSelection` and `watch`, so one edited
  row re-renders one `React.memo` row instead of all (10 000 rows: 10 000 renders → 1; the edit
  ~240 → ~165 ms). A class instance in a selection still makes its container count as changed. (superseded: see "Public contract at first release").
- `CarburetorScope.toJSON()` serializes the stores' wire forms in one pass without `dehydrate()`'s
  copy, so `JSON.stringify(scope)` equals `JSON.stringify(scope.dehydrate())` at about half the cost;
  `dehydrate()` stays the detached form. The `persist` and `CarburetorHistory` doc comments now
  describe the behaviour. (superseded: see "Public contract at first release").
- **Breaking (round 33):** `persist()` coalesces writes by default — one `JSON.stringify` per
  microtask instead of one per write (50 one-field writes on 10 000 rows: 218 → ~3–6 ms). Pass
  `coalesce: false` for the previous behaviour, where a write lands in storage before the call that
  caused it returns; the disposer flushes a pending write either way.
- **Breaking (round 33):** `ResourceCache.keyOf`, `pathOf`, `pathOfKey` and `getEntryByKey` are
  `protected`; read entries through `resolve(args)` or `getEntry(args)`. `encodeCacheKey` and
  `getInitialCacheEntry` are no longer exported (`getInitialResourceData` stays). `Computed` no longer has a
  public `getSnapshotVersion()`: the render-to-subscription token moved behind the internal
  `Symbol.for('react-carburetor/v1/computed-snapshot-version')` protocol, which stays compatible
  across package copies.
- A computed that returns a live branch (`read(store).rows`) is no longer walked through its read
  proxies on every settle: an edit of a consumed field at 10 000 rows costs ~0.1 ms instead of
  hundreds of milliseconds, and the walk no longer subscribes the computed to every row's key set.
  `containsExoticValue` reads engine views through their raw targets.
- `computed(body, {equals})` keeps the previously announced reference when `equals` judges a
  recompute content-equal, for observed and unobserved computeds, so `get()` no longer hands out a
  fresh equal object that re-renders memo children. Live and exotic results still announce.
- `useCarburetorValue` reuses its snapshot when no write since the last one concerned what the
  selector read, and — with an inline selector — when the selector returns the same live view. A
  10 000-row selection re-renders its parent in ~6–15 ms instead of 400+ ms (with an unrelated
  write: ~31–37 ms against 244–527 ms).
- A store answers the commit-time drift check in O(1) for a subscription whose read set it holds,
  from the version at which the last notification matched that subscription; the write-log walk
  remains the fallback (open transaction, wildcard or watermark, grown read set). Reading an
  observed computed after an unrelated write: 7.5 ms → ~0.002 ms at 10 000 paths.
- `sameSelection`, `detachOpaque` and the development escape report enumerate engine views through an
  internal keys hatch (the key-set marker `Object.keys` recorded, without a descriptor trap and a
  discarded wrapper per key): 2.2–2.9× faster at 10 000 rows with identical read sets and verdicts.
  No public API.
- `CarburetorHistory` folds a later patch at or under an earlier object patch of the same entry into
  that patch, so an object written and then edited (or replaced) in one update or transaction no
  longer clones the whole baseline: 50–70 ms → ~0.1 ms at 10 000 rows. A patch whose endpoint holds a
  class instance records an opaque entry instead of throwing from the patch listener.
- Settled readonly `ResourceCache.forgetAll()` shares one ownership/removal preparation.
  Active-request removal retains synchronous abort-listener ordering and its conservative fallback.
- Mutation-only primitive history cancellations avoid unrelated full-state capture. Empty-diff root
  installations mark existing queued publications mixed, including deferred descriptor changes;
  standalone no-value-change installation remains silent.
- Sparse selections retain the dense-prefix path, then traverse present own indices at the first
  hole, preserving structural tracking without a library loop over every absent slot.

- Store root replacement and sync/deferred delivery share one installation/commit boundary with
  explicit origin, owner and graph representation. Ordinary replacement/mutation facts reuse frozen
  defaults; scalar writes keep their existing patch path.
- Slot/cache requests and answers use cohesive lazy runtime records instead of parallel request,
  controller, failure and retry/invalidation side channels. Active slot loads survive public setData;
  failed pre-loader publication restores the previous reload target, and cache restore retains
  callback-started requests alongside normalized captured siblings.
- History suppresses only its exact replay owner, preserving fresh branches after deferred mixed
  publications and independent recorders. Zero-argument `publication` callbacks remain supported for
  custom producers; the history constructor requires only the methods it actually uses.
- Watch/class/hooks explicitly close selected values and read sets before transfer. Completed reads
  have a readonly internal surface; computed dependencies retain their intentionally extendable path.
- Owned graph copying uses named history/operational policies. Strict history admission and ordinary
  snapshot behavior are unchanged; no runtime ownership mode is inferred from an ambiguous boolean.

- **Breaking:** store state is now defined as own enumerable string-keyed data (an array's is its
  elements and `length`). Symbol keys, getters and setters, non-enumerable properties and non-index
  keys on an array are rejected: development throws at the constructor, `setData`, `restore` and
  `draft` writes; a symbol key or a non-data `defineProperty` through `draft` throws in every
  build. Symbol keys no longer widen a write to the whole store, `deepClone` no longer copies
  them, and `snapshot()`/`restore()` no longer lose or wake on what diffing could not see.
  Migrate to a string key, a `Map` or class instance, or a `computed`. `deepClone` of a row is
  about 2× faster and `snapshot()` of 4000 rows about 1.9× faster.
- `subscribe(callback, {reads})` copies `reads`, as its documentation always promised: changing the
  set afterwards no longer desynchronizes the index, and a `ReadonlySet` that is not a `Set` works
  with `extend`. The engine's own callers hand their sets over without a copy, so mounting is
  unchanged.
- **Breaking:** `watch(callback, reads?)` is now `watch(select, onChange)`: `select` runs against
  a tracked read of the data, its reads become the subscription, and `onChange(next, previous)`
  runs only when the selection changed (compared like `connectSelection`). For every write, use
  `subscribe(callback)` and `unsubscribe(id)`.
- **Breaking:** `TPath`, `TPathSet`, `TPathRecorder`, `WILDCARD_PATH` and `TAliasLedger` are no
  longer exported. `subscribe(callback, {reads})` and `read(record)` stay as the engine's
  extension contract, typed with `ReadonlySet<string>` and `string`; the path grammar is not a
  stable user-facing API.
- **Breaking:** `IResourceSource` is `resolve(args) → {key, path, view}` plus `load(args)` instead
  of six members. `ResourceCache` keeps `keyOf`, `pathOf`, `pathOfKey`, `getEntry` and
  `getEntryByKey` as its own methods. (superseded: see "Public contract at first release").
- **Breaking:** `fromJSON(value)` adopts `value` instead of copying it: hand it freshly parsed
  JSON. `restore` still copies; resource stores keep hydrating through their `restore`.
- **Breaking:** `CarburetorHistory` takes `ICarburetor<T> & IPatchSource`: every `Carburetor`
  qualifies. `attachPatchListener` takes `{patch, publication?, ownRestore?}`, not a function;
  hand-written sources must honor requested pre-subscriber publication and exact restore-owned
  installation callbacks. Patch-only callers pass `{patch}`. A subclass that overrides `snapshot()`
  must also implement `captureHistory(own)`: `CarburetorHistory` throws at creation without it. (superseded: see "Public contract at first release").
- **Performance:** `CarburetorHistory` records the patches behind each change instead of a deep
  copy of the state: one title write at 4000 items went from 3.9–5.1 ms to ~0.01 ms, and 50 entries
  retain 0.5 MB instead of 20.5 MB. A change the write proxy cannot describe still records a full
  copy either side of it. Undo and redo install through `restore`, so they wake only what they
  change and a store overriding `restore` (a `ResourceCache` aborting in-flight requests) keeps
  working.
- **Performance:** enumerating a branch (`Object.keys`, `values`, `entries`, `for…in`, spread)
  subscribes to its key set, not to every leaf below it, and at the root no longer to every write
  in the store. A list parent laying out rows from `Object.keys(items)` is no longer re-rendered by
  a title edit: 5.0–13.6 ms → 0.36–0.48 ms per edit at 4000 rows.
- **Performance:** `setData`, `restore`, `fromJSON`, undo and redo announce a structural diff
  instead of waking every subscriber, and replacing an object or array through `draft` records only
  the leaves that differ. Undoing one title edit at 4000 rows re-renders 1 row instead of 4000;
  `setData` with an equal copy re-renders nobody (209 ms → 7 ms); a title keystroke written as an
  object replacement no longer recomputes a filter reading only `done` (30.7 ms → 0.7 ms).
  `setData` keeps `getData() === data`; `restore` copies only what it assigns, so untouched
  branches keep their identity. A presence check (`'k' in items`) is no longer woken by a
  replacement of the same kind.
- **Performance:** the commit-time drift check compares the store's recent writes with the paths
  the render read instead of the store version, so a write elsewhere in the store between a render
  and its commit costs no second render: mounting 4000 rows next to a sibling that writes on mount
  renders 4000 rows instead of 8000.
- **Performance:** `ResourceCache` keeps an entry count and an LRU-ordered ledger instead of
  counting, filtering and sorting every entry on every fetch and every answer (O(N²) over a list of
  resource rows): 4000 resource rows settle in 1.6 s instead of 8.1 s at the default `maxEntries`.
- **Performance:** computed invalidation marks each stale node once: a write through a 26-node
  ladder of diamonds made ~950,000 marks and now makes 48 (58–77 ms → 0.1 ms). A recompute reads a
  published flag instead of a lookup per path and decides read-set equality while recording.
- **Performance:** fewer allocations per operation — `connect()` keeps its per-render source and
  entry on the connection instead of two Maps per render, facades share one empty target, commit
  and unmount run plain loops, `SubscriberIndex` files each read set once (no second owned copy)
  and matches without arrays or closures, `shallowEqual` compares two arrays by length and index
  (~10× faster on 4000 ids), `sameSelection` allocates its WeakMaps only for containers, and
  failure lists are allocated on the first failure.

- **Breaking:** `ComponentUpdateThrottle`, `CarburetorScope`, `CarburetorHistory` and
  `Diagnostics` members are prototype methods instead of arrow-function fields, like the stores
  below, so a subclass override written as a method is reached. Detached calls
  (`onClick={history.undo}`, `const {get} = scope`) must bind or wrap in an arrow.
- **Breaking:** `extend(id, path)` moved from `ICarburetorSubscription` to `ICarburetor`. Only
  stores implement it; a custom subscription source no longer has to, and `Computed` no longer
  carries a no-op. (superseded: see "Public contract at first release").
- **Performance:** a symbol read records nothing. Writes through symbols already wake every
  subscriber, so `concat`, `Object.prototype.toString`, `String(obj)` and React's development
  prop logging no longer subscribe a reader to every write in the store. (superseded: see "Public contract at first release").
- **Performance:** a read set that moves by one path re-registers only that path
  (`SubscriberIndex` diffs against what it filed): 1.1 ms → 0.08 ms per re-subscribe at 1000
  paths. Single-subscriber index buckets hold the bare id, and the per-subscriber ancestor cache
  is gone: index bookkeeping fell from about 2.2 KB to 0.6 KB per three-path subscriber.
- **Performance:** a `connect()` declaration keeps its state in one object and its facade traps on
  a shared handler prototype. Components allocate `tracked` and `effects` on first use, update
  commit slots in place, and release a consumed render attempt's collections. Read handlers
  memoize child paths, the write proxy builds a path only when it records one, and a proxy-cache
  hit allocates nothing.
- **Breaking:** store, cache and computed members (`getData`, `read`, `subscribe`, `watch`,
  `setData`, `preEmit`, `emitUpdate`, …) are prototype methods instead of arrow-function fields,
  so a subclass can override them with method syntax and call `super`. Code that detaches a
  store method without binding it (`const {getData} = store`, `onClick={store.load}`) must bind
  it or wrap it in an arrow.
- **Performance:** writes wake only the components they concern.
  - An index or `length` write on an array records that key: `push` no longer re-renders every
    existing row, and replacing `items[5]` re-renders one row.
  - A presence check (`has`, which `map`/`forEach`/`filter` run per index) records the element's
    branch marker, so a parent rendering `items.map(...)` is not woken by an edit inside a row.
  - Inherited keys (`Symbol.iterator`, `map`, `constructor`) record nothing, so `for…of`, spread
    and destructuring no longer subscribe a component to every write in the store.
- **Performance:** a consumer reading leaves off a computed's live result amends the dependency
  one path at a time (`Carburetor.extend`, `SubscriberIndex.addPath`) instead of re-subscribing
  the whole read set per leaf; a list re-render through a computed was O(N²) (4.4 s for one
  edit at 1000 rows).
- **Performance:** `AntiHookComponent` instances keep fast properties: the `render` accessor is
  one shared getter/setter pair instead of a closure pair per instance, which put every
  instance after the first into dictionary mode.
- **Performance:** read and write proxies share their traps on a handler prototype (one small
  handler per proxy instead of eight closures); render attempts allocate their collections on
  first use and key them by object; `useCarburetorValue` keeps one root read view per hook;
  `subscribe()` adopts its read set (`watch()` still copies); cache eviction asks the index for readers instead of scanning every subscriber. (superseded: see "Public contract at first release").
- **Breaking:** `SubscriberIndex`, `pathsIntersect`, `getUid`, `isTrackable`, `SyncUpdateScheduler`
  and its `syncUpdateScheduler` instance are no longer exported from the package entry point.
  They were building blocks that never needed a semver contract of their own; they stay inside
  the engine, reachable only through internal import paths for code that lives in this repo.
- **Breaking:** `AntiHookComponent.useEffect` now takes `(name, callBack, deps)`, with the name first and callback second.
- **Breaking:** `Carburetor.watch` now takes `(callback, reads?)`, the same argument order as
  `subscribe(callback, options)`; `reads` is optional and defaults to every write (the wildcard
  path), so `watch(callback)` replaces `watch(new Set([WILDCARD_PATH]), callback)`. (superseded: see "Public contract at first release").
- **Breaking:** `carburetorToken` no longer throws when a name is already claimed — an HMR
  reload re-declares the same token, and throwing turned every edit into a crash. Development
  reports the collision once via `diagnostics.report` and still returns a working token, built
  from the factory just given, so a scope that has not instantiated that id yet picks up the
  reloaded factory. An empty name is still rejected with a thrown error.
- **Performance:** several small render/write-path allocations removed: attempt-map keys are
  computed once instead of re-concatenated per read; a commit adopts its render attempt's read
  set as the committed subscription description instead of copying it (the set is provably
  immutable once the attempt closes); `emitUpdate`/`UpdateBatch` hand off the writes `Set` by
  reference instead of copying it; `ResourceCache.getEntry` returns one shared frozen view for
  every cache miss instead of a fresh object per call; `useResource` derives its cache key once
  per render instead of serializing the arguments twice (once for the read path, once for the
  entry); `escapeCacheKey` skips its escape pass when the key holds neither `~` nor `.`. `IResourceSource` gains `keyOf`,
  `pathOfKey` and `getEntryByKey`; a custom implementation must add them. (superseded: see "Public contract at first release").
- **Performance:** `useCarburetor` now keeps one persistent root read view per (component
  instance, carburetor), reused across renders while the carburetor's `getData()` object stays
  the same, instead of allocating a fresh read-tracking proxy on every call — the same steady-state
  reuse `connect()` already gave a declared view. Rebuilds only on `setData`/`restore` or a
  different carburetor; a non-trackable root (`isTrackable` false) is unaffected, since `read()`
  never builds a proxy for one anyway. The per-carburetor cache is a `WeakMap`, created lazily on
  a component's first `useCarburetor` call, so a `connect()`-only component pays nothing for it.
  Measured with `perf/scenarios/components/proxy-reads.mjs`: a cache hit reading one field costs ~0.0003
  ms/op against ~0.0010-0.0011 ms/op for a fresh proxy — roughly 3-4x faster in the common
  few-fields-per-render case; the gain narrows as the number of fields read per render grows,
  since the read work itself then dominates the one avoided allocation.
- **Breaking:** a class-field `render` (`render = () => ...`) is no longer supported.
  `AntiHookComponentFoundation`'s constructor installs `render` as a non-configurable own
  accessor, so a subclass's class-field `render` throws a `TypeError` at construction instead of
  being silently accepted. Declare `render` as a method; `no-lifecycle-class-property` (H13)
  flags a class-field `render` at lint time with an actionable message. Assigning `this.render =
  fn` from a constructor body is still supported.
- **Performance:** `AntiHookComponent` no longer wraps each instance in a `Proxy` to intercept
  `render`. The render-attempt boundary is installed once, as a non-configurable accessor for
  `render` alone, so every other property read or write — props, state, user fields — is a plain,
  untrapped access again. `useCarburetor`, `connect`, `connectSelection`, `declareConnection`,
  `useComputed`, `useResource`, `useEffect`, `reportTeardownFailure` and `runTeardownStage` moved
  from per-instance arrow-function fields to prototype methods, so a component no longer allocates
  nine closures per instance; `onCarburetorUpdate` stays a bound field, since it is passed to
  `subscribe()` as a callback.
- `Computed` keeps its subscribers in a `Map`: `get()` no longer allocates the subscriber id list
  on every call, so S components re-rendering from one computed cost O(S) instead of O(S²)
  (4000 subscribers: ~8.6 s to ~3.5 ms per five write-and-read waves).
- `persist()` writes `JSON.stringify(carburetor.getData())` instead of stringifying a
  `snapshot()` deep clone: `JSON.stringify` never mutates its input, so the clone was pure
  overhead. `deepClone` now copies keys by plain assignment instead of `Object.defineProperty`
  per key (falling back to `defineProperty` only for an own key literally named `__proto__`) and
  walks `Reflect.ownKeys` directly instead of building a filtered array first. Measured on a
  1000-row store: the persist write dropped from ~7.3 ms to ~1.2 ms per call, and `deepClone`
  itself from ~9.4 ms to ~2.6 ms. (superseded: see "Public contract at first release").
- `useCarburetorValue()`'s default `isEqual` is now the same structural comparison
  `connectSelection()` uses — own data properties and `Object.is` values, recursively through
  plain objects and arrays — instead of `Object.is`. Every selected object is detached into a
  fresh container, so `Object.is` could never call two of them equal: an inline selector rebuilt
  every render, or a write that replaced an ancestor of the selected data without changing its
  content, always re-rendered. A `Map`, `Set`, `Date` or class instance still always compares as
  changed. Pass `Object.is` explicitly for the previous behavior. The default comparison runs
  before the selected value is detached, so a match skips the copy; a custom `isEqual` still
  receives detached values. (superseded: see "Public contract at first release").
- The demo app uses the library's whole feature set where an app would need it: stores resolved
  from a `CarburetorScope`, the list loaded through a `ResourceCarburetor` with cancel and reload,
  per-todo details in a `ResourceCache`, a filter with computed visible ids, a
  `connectSelection()` stats child behind the props gate, bulk actions in a `transaction`,
  undo/redo, a persisted filter, a throttled status store and a hooks-interop badge.
- The internal lint rules' `RuleTester` suites run from one test file: each `RuleTester` process
  reserves a ~6 GB buffer, and one worker per rule file intermittently failed that allocation.
- `carburetorToken(create, name)`: a token's `id` is a caller-chosen name instead of a number
  from the process-local counter shared with stores and components. `CarburetorScope.dehydrate()`
  keys its payload by it and `hydrate()` matches on it across the server/client boundary, which a
  counter could not guarantee: any carburetor, component or token created before this one in one
  bundle but not the other shifted every later id, and the client silently hydrated from defaults.
  Two tokens claiming one name in a process are rejected, and `hydrate()` reports payload keys no
  token claims in development — a subset hydration stays silent and legitimate in production. (superseded: see "Public contract at first release").
- `subscribe(callback, options)` takes an options object instead of positional `customId` and
  `reads`, and copies the read set it is given.
- `Carburetor<T extends object>`: a primitive store silently degraded to wildcard tracking.
- The public entry point exports a curated surface; the tracking proxies, proxy cache, path
  string plumbing and batch coordinator are no longer exported, and a test pins the surface.
- Internal imports no longer reach up out of their directory: `../../Models/Paths` is now
  `@/Carburetor/Models/Paths`, an alias resolved by TypeScript, Rstest and both bundlers, and
  rewritten to a relative path in every published output — JavaScript and declarations alike, which
  a build check confirms. An unpublished lint rule enforces the direction and rewrites offenders
  under `oxlint --fix`. Consumers see no change.
- The scope pieces (`CarburetorScope`, `carburetorToken`, `CarburetorProvider`,
  `CarburetorContext`) moved into `Component/Scope/`. Import paths inside the package changed;
  the published entry points did not.
- Sources are laid out one export per file, with related types grouped in `Models/` and at
  most seven entries per directory. The engine now reads as `Models/`, `Store/`, `Derived/`,
  `Resource/`, `Component/` and `Tooling/`. The published entry points are unchanged.
- Closed sets of values are enums rather than unions of string literals: `EResourceStatus`
  replaces `TResourceStatus`, and the Redux DevTools protocol strings became
  `EDevToolsMessageType` and `EDevToolsAction`. Enum values match the previous strings, so
  serialized state stays compatible.
- `ResourceCarburetor.load(args)` no longer takes the internal notification flag, and its
  argument type defaults to `void`, so a resource without arguments is loaded as `load()`.
- Data read through a carburetor is typed deeply read-only, so the compiler rejects a write
  instead of leaving it to the runtime guard.
- `peerDependencies` widened to React 18 or 19.
- Updates are delivered immediately by default. Previously every update was delayed by a
  global 40 ms throttle window.
- `useCarburetor` returns tracked data instead of the carburetor instance. Data read this way
  is read-only; mutating it throws.
- `AntiHookComponent` owns the React lifecycle instead of monkey-patching the subclass's
  methods in the constructor. Subscriptions are established in the commit phase, so render is
  pure and an abandoned concurrent render leaves nothing behind.
- `preEmmit` / `emmitByKey` renamed to `preEmit` / `emitByKey`.
- Tooling moved to Rslib, Rsbuild, Rstest, oxlint and TypeScript 7; the demo app moved from
  Create React App and Bootstrap to Rsbuild and Tailwind CSS; React upgraded to 19.
- `AntiHookComponent.tsx`'s per-attempt connection resolver/recorder, duplicated between
  `connect()` and `connectSelection()`, and its pure selection-comparison/detachment helpers now
  live in `Component/Connection/` and `Component/Models/`; the class itself keeps only lifecycle
  orchestration. The public API and its behavior are unchanged.
- **Breaking:** `ICarburetor.extend` and `ICarburetorSubscription.hasDriftSince` moved to an internal
  symbol-keyed protocol (`Symbol.for('react-carburetor/v1/subscription-extend')` /
  `.../subscription-has-drift`); they are no longer part of the public interfaces or the package
  exports.
- **Breaking:** `toJSON()` is the wire form without a copy (live data; resource stores add the
  settled key) instead of a detached snapshot; `persist` writes `JSON.stringify(store)`. Use
  `snapshot()` for a detached copy — `CarburetorScope.dehydrate()` and `connectDevTools` do.
  `IInspectable` now requires `snapshot()`, and `CarburetorScope` only dehydrates instances that
  provide it.
- **Breaking:** `IPatchObserver.ownRestore` removed along with the registry's one-shot pending claim;
  use `restoreClaim(state)` returning `{owner, representation, adopt}`.
- `Carburetor.captureHistory` no longer throws when `snapshot()` is overridden: the default owns the
  live graph, and only classes whose wire form differs need an override.
- **Breaking:** a connection/`select` selection follows the state model: plain objects copy own
  enumerable string fields with normalized descriptor flags, omitting symbols and non-enumerable
  fields. Arrays retain length, holes and own numeric indices, including non-enumerable ones, but
  omit extra named and symbol keys. Array flags are not uniformly normalized: flat selections and
  sparse tracked detachment can preserve non-enumerable index flags; descriptor-only changes are
  not a stable selection-equality guarantee. An accessor's getter runs once. A detached Date
  compares by time, a Map/Set by content over primitive keys (object-keyed collections and class
  instances still count as changed), so an unchanged `Date`/`Map`/`Set` field no longer re-renders
  a gated child.
- Reading an opaque value (class instance, Map, Set, Date) no longer walks its reachable graph on
  every read: the answer is cached per native and revalidated by a per-root generation that only
  topology changes bump. Measured against `1a02d29`: repeated read of an instance with a 10000-row
  payload 9110 → 0.24 µs; iterating a `Map(10000)` through a view 17.9× → 1.11× raw iteration.
- Read proxies are found through a `Symbol.for('react-carburetor.rawTarget')` hatch instead of a
  process-wide registry insert per proxy; fresh 4000-row tree construction 0.57–0.75× of before,
  cached re-walk unchanged within noise (0.94–1.17×).
- `computed` and `watch` keep one persistent read tree per source and rebuild it only when the
  store's data object changes; `watch` re-subscribes only when its read set changed. One write at
  4000 rows: observed computed recompute 18.8 → 7.95 ms (0.42×), watch fire 13.8 → 4.65 ms (0.34×).
- Smaller costs: `ResourceCache.resolve` for primitive ids 435.7 → 146.7 ns (clock and LRU work only
  when `ttl`/`maxEntries` are finite); subscriber filing 525 → 410 ns per path (0.74×, no per-path
  array/closure); selection compare 2.77 → 0.93 µs and detach 3.05 → 0.59 µs for a two-field
  selection; `useCarburetorValue` initializers run once instead of every render.
- **Breaking:** `Carburetor.notifyWrites()` and the `INotifiable` interface are gone from the public
  surface; the batch coordinator reaches a store through the internal
  `Symbol.for('react-carburetor/v1/store-notify-writes')` protocol, like `extend`/`hasDriftSince`.
- A container built from draft branches (`d.rows = d.rows.map(...)`, `filter`, spread, `concat`,
  `{...d.meta, extra: d.rows[0]}`) no longer leaves write proxies inside state: assigned values are
  exchanged for their raw targets, `getData()` never returns a `Proxy`, row identities survive
  `map(r => r)`, and a leaked view can no longer publish phantom writes. In development a view found
  in state throws.
- **Breaking:** on a draft array, `sort`, `reverse`, `splice`, `shift`, `unshift`, `copyWithin` and
  `fill` run natively on the raw array and record one path per changed index plus `length` and the
  key set, instead of field-diffing every shifted row: a `sort` comparator and a `fill` value see raw
  elements, `splice`/`shift` return raw removed elements, and a reader of a field that happens to be
  equal between neighbouring rows is woken like any reader of a moved row. `splice(0, 1)` on 10 000
  six-field rows 143 → 6.7 ms (135 → 10.6 ms with 10 000 row subscribers); the same call with a
  `CarburetorHistory` attached 242 → 114 ms, undo and redo unchanged.
- `computed` over many computeds that read one store merges their read sets in linear time: 1600
  per-row computeds under one observed total 468 → 14.6 ms per write (800: 112 → 7.1 ms).
- `diffPaths` skips reference-equal children before building any path, segment or key list, and walks
  arrays by index (long sparse arrays by own index): `setData` with one changed row of 10 000
  2.44 → 0.31 ms and 85.5 KB → 1.5 KB allocated.
- Path memos of the draft and read proxy trees follow the live key set instead of every key ever
  touched: a 100-key rolling window over 400 000 keys stays within a 2.4–2.8 MB band (baseline grows
  ≈ 13.8 MB per 50 000 keys); key enumeration through a view retains 2891 → 1740 KB per 10 000 keys.
- `WriteLog` stops indexing an oversized emit as soon as it passes its capacity.

### Fixed

- The development report "the same object was reached at two paths" (and its write-side twin "also read at") no longer fires for an object that merely moved: replacing a branch (`draft.round = {options: [b, a]}`, `setData`, a moved subtree) forgot only the replaced object, so the objects inside it kept the paths they had left and were reported against their new ones. A remembered path is now resolved against the current state first, and only an object still sitting there counts. Real aliases (one object twice in an array, a target that is also an option) are reported as before.
- A computed that re-subscribes with the same id and callback after its read set changes keeps its registration, so its dependents are notified within the same wave.
- `require-module-function`: a protected IIFE inside `render` no longer leaks its render state into the synchronous callbacks after it.
- The native bridge re-scans a result adopted from another worker when the file was saved after that run, and a failed run no longer leaves another base set's result in the cache.
- `no-parent-import` (repository rule): the fix keeps the import's original quote style.
- `no-store-write-in-render` no longer counts `getFailure()` and `resolve()` as writes.
- A computed whose body throws during an observed settlement no longer leaves stale UI: subscribers are woken once while the value and version stand still, the next read rethrows into the error boundary, and delivery resumes once the body recovers.
- `hydrate` no longer loses state for tokens that were not listed.
- `ResourceCache.clear()` aborts requests whose entries were removed by a state replacement and settles the
  promises of all requests cancelled by the clear.
- React Native synthetic events are dropped by resource handles on runtimes without a global `Event`.
- Resource slot settlement, abort and memory publication prepare an owned graph for readonly value-descriptor
  replacement.
- DevTools no longer echoes a time-travel jump back as a new action.
- `no-capturing-hook-selector` checks the selector by the hook's argument position — argument 2 of
  `useCarburetorValue(source, select, isEqual?)` and argument 3 of `useResourceValue(source, args, select, isEqual?)`;
  `useComputedValue` takes no selector and is not covered. The same `no-memo-over-store-read` rule resolves a
  memo callback that is a named function declaration, not only an inline arrow or expression.
- `no-memo-over-store-read` counts only runtime (Read/Write) references: a `typeof value` in a return type is no
  longer a store read, and a callback declared before the store-hook binding it reads is still reported.
- `require-subscription-disposal` resolves `undefined` options through semantic scoping — a shadowing local named
  `undefined` is unknown options — and treats `void 0` as explicit nullish.
- One allocation reports once: a local handler passed through `useCallback(handler)`/`useMemo(() => handler)` no longer
  double-reports `no-handler-created-in-render` at the prop — its declaration is covered by `no-function-in-render` when
  it captures and by `require-module-function` when it does not; module-level advice requires no references to
  non-module outer bindings, lexical `this` or `arguments`.
- `no-store-write-in-render` matches store receivers by resolved binding, member chain and owning class instead of
  source text, so same-named parameters in different components no longer share file-wide evidence.
- `require-subscription-disposal` reports a discarded subscription whose options are explicitly `undefined` or `null` —
  with no options object nothing can carry an id.
- `shallowEqual` no longer treats a key inherited by the right operand as satisfying an own key of the
  left one, so `{equals: shallowEqual}` can no longer suppress the publication of a computed whose
  key set changed; the comparison is symmetric again.
- The `persist` documentation states that `coalesce: false` writes on every notification, which lands
  before the writing call returns only with immediate delivery (a throttle or a transaction delays it).
- `persist`: the disposer writes the latest state even when a deferred update scheduler such as
  `ComponentUpdateThrottle` had not yet delivered the subscriber callback, which `unsubscribe` cancels;
  version drift is written at dispose in both coalescing modes.
- `no-async-transaction` no longer reports an `await` that computes a call argument
  (`transaction(await load())`); only the function passed as the first argument is the batch body.
- The lint bridge no longer fails with "no native binary" in isolated installs (pnpm): the binary is
  also resolved through the project's own `carburetor-lint` dependency, not only from
  `@react-carburetor/core`'s position in `node_modules`.
- `no-async-effect` resolves the callee returned by an effect body to its binding through the semantic
  model (parameters, imports and non-function initialisers of the same name no longer cause a false
  report), and `no-async-transaction` reports a bare `transaction()` only when it resolves to a value
  import from `@react-carburetor/core`.
- `no-async-effect`, `no-duplicate-effect-name` and `require-effect-deps` only check `this.useEffect(...)`,
  and `no-async-effect` resolves the name of a returned call lexically, so an unrelated `useEffect`
  method or a shadowing local function no longer produces an error. `no-async-transaction` reports a
  bare `transaction(...)` only when the file imports `transaction`.
- A stale-while-revalidate fetch started by `ResourceCache.suspend()` no longer leaves an unhandled
  rejection when the loader's rejection throws while being described; the cache keeps its published
  failure and an explicit `load()` still rejects.
- The `no-async-transaction` rule no longer reports an `update` call on an unrelated receiver; only
  `transaction()` and `this.update()` are batching calls.
- `carburetor-lint --fix` keeps the original file's permissions (for example the executable bit of a
  CLI script) across its atomic write and removes the temporary file when publishing fails.
- The native CLI no longer reports success for a missing path or an unreadable source file: access,
  traversal and read errors go to stderr and exit with code 2 in report, `--fix` and `--fix-dry-run`
  modes. The npm launcher also exits with code 2 on a spawn failure or signal termination and passes
  the binary's own exit code through unchanged.
- The lint bridge hashes the full working directory for its lock names, so two projects sharing a long
  path prefix no longer share a lock, and a failed re-scan can no longer make the previous answer look
  fresh.
- `CarburetorHistory` no longer corrupts a node holding a literal `__proto__` key added in the same
  update as its parent: folding assigned the key through the inherited setter, so undo/redo restored a
  different prototype instead of an own key.
- The lint bridge (`@react-carburetor/core/lint`) no longer keeps the first answer for the life of a long-lived
  host: a file saved after the cached native run began triggers one fresh scan. Unsaved editor buffers
  are still not analyzed; native reads saved files.
- Truncating an array through `draft` (`draft.rows.length = n`) now invalidates the native-alias ownership
  index; previously it did not (found while fixing R39-03).
- A `computed` whose result holds store data (`read(store).items`) no longer keeps handing out a view of
  the old data object after `setData` or `fromJSON`: both swap the data object while recording only the
  leaves that differ, which a result that read none of those leaves never matched. A non-primitive
  result is now stale once the store's data object changed; primitive results are unaffected. Pinned
  by `__tests__/Engine/Derived/Computed/Freshness/ReplacedData.test.ts` and the `liveresult/replace-data`
  gate.
- Selection equality observes Map/Set insertion order, keeps equal Invalid Date snapshots stable,
  and canonicalizes native/plain view identity without losing tracked reads or alias topology.
- Sparse selection consumers observe hole-to-own-undefined additions and later deletions.

- A scalar draft write no longer rebuilds the native-alias index: with a `Map` in the store, each
  write-then-read cycle walked the whole tree (128 rebuilds over 64 cycles, now 2). Only a
  container added, replaced or removed refreshes it; deleting a container used to rely on that
  blanket refresh and now does it itself.
- A restore claim set by a custom producer no longer outlives an intermediate patch when exactly
  one observer is attached; it already did not with several.
- React 18 CI builds fresh package distributions after its dependency swap before running
  built-format regressions; generated `dist` is no longer assumed to exist in a fresh checkout.

- Cache invalidate/invalidateAll can mark accepted readonly entries stale through owned operational
  replacement. Bulk preflight finishes before live writes or request invalidation epochs change;
  no-op locked flags stay unchanged, raw failures/native aliases and late-request stale state survive.

- Operational resource/cache graph replacement preserves native accessor metadata without invoking
  getters or setters; unrelated native payloads no longer block requests or locked-slot removal.
  Actual history capture still rejects accessor-bearing native endpoints.

- Readonly resource/cache replay can restart through public load, suspend and refresh: operational
  fields are prepared on an owned graph without modifying captured endpoint restrictions.
- Failed pre-loader publication unwinds only its own request, preventing orphaned shared promises.
- Cache eviction/forget physically remove locked dictionary slots by owned replacement before
  changing the eviction ledger, preserving surviving entry failure ownership and native aliases.

- Readonly transient resource/cache replay normalizes Pending to Idle and refreshing to false
  without assigning through locked descriptors. Lazy owned graph copies preserve aliases/flags;
  reentrant publications retain graph ownership without suppressing their independent branches.

- Resource owned replay does not assign an unchanged normalized status into a readonly endpoint,
  preserving Idle/Success/Error descriptor flags and usable undo/redo cursors.

- Newly restrictive value-changing branch replacements and additions retain readonly/configurable
  flags through history redo. Producer payload copies preserve restrictions before classification;
  descriptor-only metadata remains outside ordinary state notifications.

- History preflights owned-baseline patch capabilities, falling back to exact owned endpoints
  for readonly/non-configurable targets without mutating held snapshots.
- Snapshot restore detects changed locked object references before any sibling mutation.
- Throwing patch observers cannot interrupt attribution of applied writes or later patch delivery;
  effective changes still publish and the original first observer error is retained.

- Cross-format consumer verification runs a temporary CJS probe instead of a large `node -e`
  argument, avoiding Windows command-line limits while retaining every runtime scenario.

- Accepted readonly values restore without partial sibling writes or native assignment errors.
  History classifies readonly ownership during capture and replays its exact owned descriptors.
- Successful same-content branch identity replacement invalidates native alias ownership even
  when no value path changes; failed replacements leave ownership intact.

- Watch files dependency reads only after comparison and changed-result detachment complete.
  Later selected leaves remain subscribed after an early difference or reordered branch.

- Equal-valued plain key reorders publish enumeration changes and refresh detached selections.
  History restores original key positions after deletion/reinsertion; ordinary scalar, numeric-key
  and array-index changes retain patch recording. Restore preflights append-impossible ordering
  before any in-place writes.

- Native alias selections reuse a root-owned path index until mutation invalidates it, replacing
  repeated full-root searches with one ownership walk while preserving precise live aliases.

- History classifies locked array descriptors during its existing ownership pass, removing
  two extra full endpoint walks for ordinary opaque changes. Primitive patches remain allocation-free.

- Persistent array connection descriptor queries remain lawful after length locks, undo/redo
  and source replacement. Detached selections keep raw descriptor flags and stable equal identity. (superseded: see "Public contract at first release").

- A cache load cancelled or superseded by a Pending subscriber before its loader runs rejects
  with `AbortError` instead of reporting success without an answer; replacement requests stay owned.

- Native Map/Set reads subscribe to ordinary writable aliases of exposed plain members, keys
  and own data fields. Watch, computed and connected renders observe plain-path writes;
  root backlinks remain coarse, and raw entry identities are unchanged.
- Supported array length locks publish even when only `writable` changes. History restores
  sparse contents and the length descriptor through undo/redo, including partial truncation;
  a restore failure before installation leaves its history cursor retryable.

- Computed announcement compares canonical underlying identities for native read facades,
  so an in-place exotic mutation cannot be hidden by an always-equal content comparator.
- History reconciles pending coalesced writes before undo/redo and drops canceled patch batches,
  including an independent recorder's inverse. Unchanged owned native graphs preserve redo
  without creating successful empty undo steps; mixed native graphs copy once with one alias ledger.
- Map/Set intrinsic arguments canonicalize tracked read/draft keys, members and roots instead
  of inserting proxy identities. Watch/computed lookup, receiver/chaining and `forEach`
  collection callbacks retain their real graph aliases across CJS/ESM copies.
- History owns Map/Set/Date graph endpoints without changing the opaque-by-reference snapshot
  contract. Producer-owned capture and exact owned replay preserve native/plain aliases,
  descriptors and wire keys. Clear resets the current baseline and removes pre-clear deferred
  work without discarding later coalesced writes or another history's entries.
- Plain history endpoints use a descriptor-safe graph copy instead of the generic native
  detacher. Native-containing graphs still use the strict copier with aliases and refusal
  boundaries intact; stored endpoints remain detached from mutable live state.
  Opaque publications capture once and reuse an immutable saved baseline until a patch needs
  its own mutable mirror. Capture classification stays local and preserves opaque sibling aliases.
- Keyed-cache raw failures belong to their entry object. Whole-entry draft/update replacement
  clears the prior raw cause before subscribers run, including same-message Errors; identical
  replacements cannot inherit it, and unrelated same-entry writes preserve it.
- Single-slot keyless `setData` replacement drops obsolete settled-key ownership before
  subscribers run, including equal-valued replacements. Exact-object no-ops and explicitly
  keyed restore/hydration retain their matching answer; current requests remain alive.
- History records nested synchronous publications separately before ordinary subscribers run.
  Subscriber- or abort-triggered writes during undo/redo form fresh branches and invalidate redo,
  rather than being suppressed as replay. Transaction/throttle coalescing remains intact.
- Multiple histories retain independent limits and disposal; replacing a patch-only observer
  does not disconnect them. Explicit patch endpoint presence preserves missing keys independently
  of every legal symbol/undefined payload; the shared opaque marker preserves snapshot replay
  when the store and history come from different CJS/ESM formats.
- Computed delivery skips registrations installed or replaced during an earlier publication;
  genuine subsequent publications still reach them.
- Supported object/array prototype changes publish a branch replacement. Snapshot, restore
  and undo/redo retain null-prototype containers instead of silently changing their topology.
- Detached selections preserve aliases between tracked plain views and raw Map keys in either
  traversal order, without losing dependency reads. Class selections copy ordinary Map/Set/Date
  values consistently with hooks and watchers; safely copied views no longer trigger live-escape
  warnings, while opaque live facades still do. One weak registry records view identity. (superseded: see "Public contract at first release").
- Replacing a cache entry discards its former raw rejection without disturbing unchanged entries
  or current requests. Explicit invalidation re-arms initially failed mounted readers after commit;
  aborting that retry preserves its quiet guard even after replacement or hydration.
- In-flight cache answers cannot consume a later explicit invalidation. Suspense-only stale
  Success reads revalidate with deferred publication; explicitly invalidated Error reads suspend
  on their retry, while failed entries remain quiet without another re-arm.
- Single-slot whole-state replacement reconciles raw errors before publication even when the
  wire message is unchanged; exact current-object no-ops and unrelated draft/update writes retain
  the original rejection. No keys are invented or current requests cancelled. Keyed-cache actions
  reconcile only affected error/status paths, preserving unrelated raw failures.
- Detached supported arrays preserve ordinary, null and `Object.prototype` topology; real Array
  subclasses remain rejected by class selections. Ordinary Map/Set/Date copies retain own data
  descriptors, hidden/symbol fields and graph links, and reject accessors without running getters. (superseded: see "Public contract at first release").
- Persistent connected plain/array/native roots detach from their current raw targets, preserving
  legal descriptor flags, raw Map-key aliases and native self-cycles after replacement or source
  swaps. Native copying uses intrinsic methods, so own `forEach`/`getTime` accessors are rejected
  without being called; native roots retain their coarse subscription. (superseded: see "Public contract at first release").
- Cross-copy selectors share weak read-view/raw-target identities, preserving Map-key aliases
  when a CJS store is consumed by an ESM hook or class connection.

- Shared throttles isolate store-local subscription ids. Synchronous delivery no longer sends
  an earlier event to a registration installed while that event is being delivered.
- Plain-object inherited names track their exact paths, so adding or deleting an own shadow
  updates computed values and watchers without broadening array-method subscriptions.
- Resource history preserves settled keys through undo/redo using complete wire snapshots,
  without constructing discarded concrete patch payloads. Key-only restores publish once;
  identical wire snapshots remain no-ops.
- Selector hooks re-evaluate a suppressed selection when their equality comparator changes.
- Persistence reports failed reads without deleting unread entries, reports malformed data
  before a separate cleanup failure, and preserves exceptions from startup error handlers.

- Computed reads refresh before deferred transaction/throttle delivery, without consuming the
  final announcement. Hook and class bridges detect same-reference exotic changes between
  render and first subscription while keeping unchanged snapshots stable.
- Draft definitions validate effective writable/configurable flags, including JavaScript's
  omitted-flag defaults. Refused assignments and deletions no longer create phantom history.
- Persisted resources retain the key needed to reuse restored successful and failed answers.
- Detached selections preserve repeated Date identity, including Date Map keys and Set members.
- Throttle callbacks remain cancellable during delivery, including enclosing batches during
  nested explicit flushes; same-id replacement discards obsolete queued registrations.
  Recursive flushes share one depth budget and recover after a loop failure. Normal flushes
  reuse pending maps and a prototype traversal callback, clear each completed batch once,
  and allocate an error list only after a failure.
- Resource cache views use `Object.is` for data, preserving signed-zero changes and unchanged
  NaN view identities.
- Development unpublished-draft checks reuse one callback per store; production instances do
  not allocate that diagnostic field.

- `restore()` lost a sparse array's growth by `length` alone: the live array kept its length and no
  update was published.
- `setData` and `restore` announced nothing when only a non-enumerable property changed, and
  `restore(snapshot())` woke every subscriber of a store holding a symbol key. (superseded: see "Public contract at first release").
- A subclass overriding `ComponentUpdateThrottle.runUpdater`, `CarburetorScope.get` or another
  scheduler, scope, history or diagnostics member with method syntax was silently ignored.
- A subclass overriding a store member with method syntax (`preEmit() {}`) was silently
  ignored: the base class's arrow-function field shadowed it.
- Two copies of the library sharing one process — a duplicated install, or the same install
  loaded through both its CJS and ESM builds — each built their own `CarburetorContext`,
  update batch, update wave and `getUid()` counter, so `contextType` silently read `null` under
  a live provider built by the other copy, a `transaction()` or `Computed` spanning both copies
  could batch incorrectly, and two computeds minting the same uid in different copies could
  drop one another's settlement (`UpdateWave.defer`) or steal one another's subscription
  (`Carburetor.subscribe`). `carburetorToken`'s duplicate-name check was also per copy, so a
  name taken in one copy went unnoticed in the other. All five are now shared across every copy
  via a `globalThis`-keyed singleton, and development builds report once when a mismatch (a
  foreign copy, or copies bound to different React installs) is detected.
- `require-module-function`'s autofix, extracting a `#name` method, also rewrote `this.name`
  calls to a same-named public member, silently redirecting them to the extracted function. The
  reference scan and the overload check now match only the target's own `this.#name` form.
- `connectSelection()` copied an `Array` subclass by swapping the prototype onto a plain array,
  yielding an `instanceof` impostor whose methods threw on their private fields. It now rejects
  the subclass with an actionable error.
- `useCarburetorValue()` rebuilt `Map`, `Set` and `Date` subclasses as the base built-in, dropping
  their prototype and private fields without reporting it. A subclass now reaches the same
  actionable class-instance error as any other class instance.
- The lint plugin's native bridge left one result file per lint run in the temp directory and
  never removed it; with a reused process id a waiting worker could read an earlier run's
  diagnostics, or a result still being written. Bridge files now live in a `carburetor-lint`
  temp subdirectory, are named after the lock's own file identity, are published by atomic
  rename and are deleted at process exit; files of dead processes are swept.
- `require-bind-for-passed-method` reported `this.method.bind(this)` as an unbound reference,
  because it treated `this.method` as passed by value everywhere except a call's own callee or an
  assignment's own target — missing that `this.method` sitting as the object of `.bind`'s property
  access reaches through it the same way `this.x.y` does. Found by dogfooding the native port on
  this repository's own tests, one of which uses exactly that pattern to demonstrate a different
  hazard.
- Subscriptions were never released on unmount, so a carburetor kept the component instance
  alive forever and the leak grew with every mount/unmount cycle.
- Updates queued while the throttle was flushing (for example from an effect writing to a
  carburetor) were silently dropped.
- Declaring `componentDidMount` or `render` as a class property in a subclass silently
  disabled all effects, because the field initializer overwrote the constructor's patch.
- Effects ran twice per carburetor-driven update: `forceUpdate` already triggers
  `componentDidUpdate`, which re-ran them.
- A cached nested write proxy kept pointing at a replaced branch, so writes after a nested
  array or object was replaced went to the stale object.
- Notification loops crashed when a subscriber unsubscribed another one while the batch was
  being delivered.
- A computed that read another computed registered no dependency and returned a stale value:
  the reader now accepts computeds, and a chain propagates.
- A computed read before anyone subscribed collected its dependencies but never observed them,
  so it silently stopped updating.
- Undo/redo deep-copied the whole state twice per step; `restore` already copies what it is
  given, so the recorded entry becomes the current state as it is.
- Development diagnostics were guarded by a runtime lookup a bundler cannot substitute, so they
  shipped to production and ran there. The guard is now a literal `process.env.NODE_ENV`
  comparison with the message inside it, verified absent from a production bundle.
- A write into an untrackable value through `draft` was lost silently: `this.draft.index.set(k, v)`
  mutated a `Map` the proxy cannot wrap, recorded no path, and `emitUpdate` then concluded that
  nothing had changed and woke nobody — not even the forgotten-`emitUpdate` warning fired.
  Handing out such a reference now records the path it came from, so the subscribers of that
  path are notified. The same held for a store whose root is untrackable, which now invalidates
  everything.
- `Object.defineProperty` on draft data never reached the set trap, so the write landed in the
  data and woke nobody. It has a trap of its own now.
- A write under a symbol key recorded no path and was dropped the same way; it now invalidates
  everything, since a symbol cannot be expressed as a path. (superseded: see "Public contract at first release").
- `update(mutate)` given an `async` callback published at the first `await` and left every later
  write unpublished with no warning; development now reports it.
- A `ResourceCache` key containing the path separator (`.` or `~`) never notified its readers:
  read, write and retention paths built different strings for the same entry. All of them now come
  from one `joinPath` builder, the same one the tracking proxies use.
- A `connect()` branch that stopped being read kept its subscription and re-rendered after an
  unrelated write, and reads from handlers, effects or child commits could pollute a render's read
  set. Reads are now attributed only to the render attempt open during render; subscriptions are
  established only by a commit.
- An array-rooted `connect()` view failed `Array.isArray` and threw on enumeration or
  serialization. The facade's object/array kind is now fixed at declaration, non-configurable
  descriptors are answered lawfully, and prototype or extension changes are rejected.
- One throwing computed subscriber or settlement could skip the delivery owed to the others;
  delivery is now isolated per observer and per queued settlement.
- A four-node computed chain re-subscribed every edge on every recompute — ten body calls per
  source write. Unchanged edges are kept now, and each node evaluates once.
- The proxy cache kept every branch wrapper forever, pinning deleted and replaced data objects; an
  obsolete entry is now collectable on its own, the moment nothing outside the cache still
  references the raw object it was minted for.
- A title-only todo edit ran the full count and sort derivation; the work now stays proportional
  to the action.
- `connect()` and `connectSelection()` resolved their source on every field access; the resolver
  now runs at most once per render attempt, shared with the baseline version capture.
- The DevTools connector re-cloned every connected store on every notification; snapshots of
  stores whose version did not change are now reused.
- A computed's first real change could be silently absorbed by another subscriber reading it
  mid-wave, between invalidation and settlement. Publication is now judged against the last value
  actually delivered, kept independently of the evaluation cache a mid-wave read can refresh.
- An unequal-depth dependency graph (a value read both directly and through a chain of derived
  computeds) could publish an intermediate, mixed-generation value before settling to the correct
  one. Invalidation now propagates downstream immediately, separately from settlement scheduling,
  so a settlement that pulls a stale dependent always recomputes it from current inputs; a
  dependency that fails to settle now correctly makes its dependents stale too, instead of one
  silently serving its last-good cached value forever.
- Restoring a resource snapshot, or hydrating a successful one into a fresh instance, lost track
  of which arguments the answer belonged to: a restored snapshot's data could be served for a
  different, unrelated key. `snapshot()`/`restore()` now carry the settled key.
- A subclass declaring a class-field `render` together with `getDerivedStateFromProps` or
  `getSnapshotBeforeUpdate` mounted with zero subscriptions, because React does not call
  `UNSAFE_componentWillMount` for a component defining either of those. The render boundary is
  now installed at definition time through a proxy over the instance, independent of any React
  lifecycle hook actually being called. (superseded: see "Public contract at first release").
- `connectSelection()`'s equality check ignored key presence/removal at equal cardinality (a key
  swapped for another with the same count) and symbol-keyed properties, so some real content
  changes did not update a memoized child. The later conservative treatment of exotic selection
  members (Map/Set/Date/class instances) as always-changed was reassessed in the round-6 review
  and kept as a deliberate correctness-over-performance tradeoff, to be revisited only if
  real-app profiling shows a measurable cost. (superseded: see "Public contract at first release").
- An abandoned render (one that suspended or threw) could leave a queued resource load to fire at
  a later, unrelated commit on the same instance. Deferred loads now live on the render attempt
  itself and are discarded with it.
- A throwing effect cleanup, or a throwing component-wide `unUseEffects`, stopped the rest of
  unmount teardown, including subscription release, leaving the store still subscribed to an
  unmounted component. Each teardown stage now runs isolated; failures are reported afterward
  instead of interrupting the stages that follow.
- A todo store hydrated with populated items but omitted counter fields published wrong (zero)
  `activeCount`/`doneCount` on its first single-item write: the write's own arithmetic zero-filled
  the missing counters before the "first derivation" fallback checked whether they had ever been
  initialized.
- The write proxy's no-op check used `===`: assigning `undefined` to an absent key created no
  property, `-0` over `+0` was treated as unchanged, and re-assigning the same `NaN` was treated
  as a write. It now requires the key to already be an own property and compares with `Object.is`.
- A nested branch of a `connect()`/`read()` view still allowed `setPrototypeOf`/`preventExtensions`
  to reach the real backing object, even though the outer view already rejected both.
- The render boundary called a subclass's `render()` with the raw base instance as receiver, while
  the base constructor actually returns a Proxy over that instance. A subclass's native `#private`
  field or method is installed on the returned proxy, so the mismatched receiver failed the
  brand check the first time `render()` (or a prototype method it called) touched one. The
  boundary now closes over and calls against that same returned proxy. (superseded: see "Public contract at first release").
- `reportLiveViewEscape` and `detachSelection` only inspected or copied one level of a
  `connectSelection()` result, so a live store view nested inside a plain object or array — or
  reachable only through a symbol key — escaped undetected and undetached, leaving a memo child
  silently stale after a change the owner's shallow copy did not carry. Both are now bounded,
  cycle-safe recursive traversals covering any depth. (superseded: see "Public contract at first release").
- `ResourceCache` inherited `restore()` from `Carburetor`, which replaced data but left the
  request/controller maps untouched, so a pre-restore refresh's late answer still passed the
  currency check and overwrote the restored entry. `restore()` is now a request-generation
  boundary: every in-flight controller/request/failure/view-cache entry is aborted and cleared
  before the restored state is installed.
- A restored `ResourceCache` entry or single-slot resource snapshot could carry `refreshing`/
  `Pending` with zero live work behind it, leaving a mounted reader stuck showing an indefinite
  pending/refreshing indicator. Restore and hydrate now normalize `refreshing` to `false` and
  `Pending` to `Idle` — restore has no render/effect to attribute a fresh request to, so it
  serializes the answer only, and an entry still marked `invalidated` gets refetched through the
  existing `useResource` fetch gate once mounted.
- A plain object's symbol-keyed branch bypassed both tracking proxies: reading it returned the
  raw, unwrapped object (mutable, unrecorded), and a nested `draft` write under a symbol key
  changed data without publishing. Both traps now record a wildcard for a symbol-keyed access and
  wrap a trackable value the same way a string-keyed branch already is. (superseded: see "Public contract at first release").
- `useCarburetor`/`connect()` made server-rendering N components over one shared store an O(N²)
  cost: every fresh read proxy's cache registered a watcher in an invalidation ledger kept per
  raw object, and every proxy construction, read and write walked every watcher ever registered
  against it. The ledger — watchers, revisions, `retire()`, `invalidate()`, and the runtime
  `WeakRef` requirement it rested on — is gone. Each proxy tree now caches its branch wrappers
  in a `WeakMap` keyed by the branch's own raw object: a removed or replaced branch's entry is
  collectable the moment nothing outside the cache still references it, so eviction needs no
  read-driven sweep, no write-driven invalidation and no explicit `release()`. (superseded: see "Public contract at first release").
- An unequal-depth computed graph (a node read both directly and through a derived chain) could
  recompute a node's body twice per write: an eager `get()` during a sibling's settlement already
  reran it against current inputs, then the node's own deferred `settle()` recomputed it again
  unconditionally. Both now check the existing valid/drifted state first and skip the redundant
  recompute when an eager pull already caught the node up.
- `ResourceCache.getEntry()`/`useResource()` still hand out the entry's stored `data` object
  itself, so mutating a field on it changes the cache silently — this is a known, documented sharp
  edge (`docs/hazards.md`, H23), not newly introduced. Reassessed in the round-3 review and kept
  as documentation-plus-lint rather than a runtime-wrapped return: `data`'s type is an
  unconstrained generic, the view is rebuilt on every render of a hot path, and this store
  deliberately refuses to wrap a frozen branch during a tracked read rather than serve one, which
  rules out the read-only strategies considered. A regression test now pins the current behavior.
- `connect()`'s and `connectSelection()`'s declaration-time shape probe caught every exception from
  its one resolver call as "source not resolvable yet," which also silently discarded a resolver's
  genuine, unrelated error; if a later call then returned the other object/array kind, the
  boundary error blamed a deferred source and gave no way to see what had actually gone wrong. The
  probe's error is now kept and attached as the `cause` of that boundary error instead of
  discarded, while a resolver that is legitimately not ready yet still declares exactly as before.

- Incremental selection snapshots (R37-01) no longer break native/plain alias topology: the initial
  detach now reports graph sharing into the reconcile's `shared` verdict through an `onSharing`
  callback (`detachCore`, collection reconcilers), so `useCarburetorValue`'s patchable flag always
  reflects the latest full walk, and `patchSelection` sends any container-valued changed leaf to the
  full reconcile instead of trusting a single subtree's ledger. Primitive leaf writes keep the
  tree-only fast path.
- A throwing patch observer no longer truncates the detailed patch batch during state installation
  (R37-02): delivery goes through the existing `deliverPatches` helper, so every already-applied patch
  is delivered and only the first error is rethrown — undo/redo restore all changed fields even when
  one observer throws.
- Patched read sets no longer grow with schema history (R37-03): with the R37-01 container-leaf
  fallback, a type-changing subtree replacement takes the full reconcile, which refiles the read set
  from scratch instead of unioning every descendant ever seen. No pruning policy was added; completed
  and deliberately extendable computed reads are untouched. Pinned by a regression test and a gate.
- The absolute 64-path cap in the selection patch planner is gone (R37-04): the patch/full decision
  is now relative — estimated work (path segments plus spine nodes) against the previous snapshot's
  shallow size (with a floor of 16) — so a 65-leaf batch on a large list patches like a 64-leaf one
  and a genuinely dense batch honestly takes the full walk.
- A primitive selection wake no longer allocates graph ledgers (R37-05): the `Object.is` verdict is
  decided in `reconcileSelection` before any WeakMap/WeakSet is created, and the hook/watch copy
  ledgers are allocated lazily, only for object-shaped selections.
- An equal-valued conditional branch switch no longer renders a `connectSelection` owner just to move
  its read set (R37-06): the connection migrates read ownership at notification time via
  `migrateConnectionReads` (re-registering the subscription and refreshing the baseline), the way
  `watch` already re-files on an equal-value wake. A source swap, a render in flight, or a selector
  throw still takes the plain re-render.

### Removed

- The global `componentUpdateThrottle` singleton, superseded by per-carburetor schedulers.
- A dead hand-written `Partial<T>` that duplicated the built-in TypeScript utility type.
