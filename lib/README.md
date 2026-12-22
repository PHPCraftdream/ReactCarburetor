# React Carburetor demo

A Todo app built on the library from this repository: class components, no hooks,
React 19 + Rsbuild + Tailwind CSS. It exercises the library's
features in the places a real app would need them.

```bash
npm ci
npm start     # dev server
npm run build # production build into ./build
```

The library source lives in `src/Carburetor`, the demo app in `src/ToDo`.

Things worth looking at while clicking around:

- every row shows its own render counter, so editing one todo visibly re-renders one row;
- the list itself reads only the filtered ids and a counters snapshot, which is why it stays put
  while you type in a row;
- the stats pills carry their own counter: switching the filter re-renders the list but not them;
- the fake server answers after 400 ms, so loading, cancel, and the details refresh are visible;
- the emit timestamp in the footer is read by a separate small component, and its store is
  throttled, because it changes on every write.

## Where each feature is used

Paths are under `src/ToDo`. Every case has a test in `__tests__/Demo` (the newer ones in `Cases/`, all under
`StrictMode`), and CI clicks through the built page in Chrome (`perf/ci/smoke/demo.mjs`).

| Feature | Where |
|---------|-------|
| `Carburetor`: `update`, `draft`, `preEmit`, `setData` | `Carburetors/TodoCarburetor.ts` |
| `@action`: several writes, one publication | `TodoCarburetor.duplicateTodo` |
| One-off events: `emit`, `on`, `useEvent` | `TodoCarburetor`, `Components/Panels/Toasts.tsx`, `Scope/createTodoScope.ts` |
| Store timers with `after` | `Carburetors/Features/NotificationCarburetor.ts` |
| `emitSoon`: publishing from inside another store's notification | `Carburetors/UndoCarburetor.ts`, `Features/TraceCarburetor.ts` |
| `watch(select, onChange)` outside React | `../index.tsx` (tab title) |
| `storeEffect` over a computed | `Scope/createTodoScope.ts` |
| `connect`, `useCarburetor`, `useComputed` | the list, the panels, `Components/Footer/EmitStatus.tsx` |
| `connectSelection` and the props gate | `TodoApp.tsx` → `Components/Header/StatsSummary.tsx` |
| `computed`, composed computeds, `keyedComputed` | `Derived/TodoViews.ts` |
| `useEffect` with a cleanup, `useStoreEffect` | `TodoApp.tsx`, `Components/Panels/SettingsPanel.tsx` |
| `transaction` across two stores | `Components/Header/Toolbar.tsx` |
| `ResourceCarburetor`: status, abort, reload | `TodoCarburetor.list`, `Components/Footer/ListStatus.tsx` |
| Search as you type: cancel and answers from memory | `Components/Panels/SearchPanel.tsx` |
| `ResourceCache`: `useResource`, `refresh`, `invalidateAll` | `Components/List/TodoDetails.tsx` |
| `updateAnswer`, `setAnswer` | `TodoDetails.tsx`, `Components/Dialog/NewTodoForm.tsx` |
| `invalidateWhere`, `clear`, `forget` | `Components/Panels/CachePanel.tsx`, `Scope/createTodoScope.ts` |
| `suspendResource`, Suspense, an error boundary | `Components/List/TodoNotes.tsx`, `NotesBoundary.tsx` |
| `CarburetorScope`, tokens whose factories resolve other tokens | `Scope/` |
| `CarburetorChildScope`: a store that lives as long as a form | `Components/Dialog/` |
| `CarburetorHistory` | `Carburetors/UndoCarburetor.ts` |
| `persist`: versions, migrations, `prune`, `previousKeys`, throttle, partitions | `Scope/createTodoScope.ts`, `Carburetors/Features/DraftCarburetor.ts` |
| Server rendering, `dehydrate`/`hydrate` | `Scope/Ssr/` |
| The hooks interop, and the lint mask that allows it | `Components/Interop/`, `.oxlintrc.json` |
| `diagnostics`: failure handler and update tracing | `../index.tsx`, `Components/Panels/TracePanel.tsx` |
| `ComponentUpdateThrottle` | `Scope/Tokens/statusToken.ts` |
| `createTestScope`, `createTestClock`, `waitForUpdate` | `__tests__/Demo` |

The fake server panel sets the latency and can fail the next request, so loading, cancel and error
states are one click away. `npm start` renders on the client; the server rendering in `Scope/Ssr/`
is exercised by the tests, and `index.tsx` hydrates when the page carries a `todo-state` element.

The rules of the public lint plugin are listed in [lint rules](../docs/rules.md).
