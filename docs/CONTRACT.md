# Meridian: contract for screen authors

Read this fully, then docs/API.md and docs/research/01..03 (features, pitfalls, user requests). Look at src/ui, src/stores, src/app/hooks.ts before writing: use what exists.

## Product
Control panel for Mihomo on a home router. Users: a homeowner on a phone, a power user on a desktop. Russian first, English complete. Same capabilities on phone, tablet and desktop: layouts change, features do not disappear.

## Stack and ownership
React 19 + TS strict + zustand, no UI library, no chart library. **Do not add npm dependencies**; discuss it first. Do not edit package.json, src/app, src/ui, src/styles, src/api/client.ts or files of other screens. Found a bug or a missing primitive there? Message the maintainer with a precise proposal, work around locally meanwhile. You own: your `src/features/<name>/` folder (default export of index.tsx is the page), and the stores named in your task.

- Text: `defineMessages({ key: ['Русский', 'English'] })` + `useM(m)`. No hard-coded UI strings. Use `plural()` for Russian counts. Tone: plain, concrete, sentence case, no exclamation marks, no emojis, no jargon where a normal word exists. Never claim more than the data proves ("за время, пока панель открыта").
- Data: read stores through selectors (`useConnections((s) => s.active)`), call actions from stores. New REST calls only via `api` in src/api/client.ts.
- Links between screens: `navigate(route, params)` / `href()` / `useParam()` from src/app/router.ts. URL params are a public contract:
  - `/connections?q=&device=<ip or name>&via=<group or node>&host=&rule=<Type,payload>&tab=closed`; also `net=`, `state=idle`, `group=device|site|node|rule`, `via=-DIRECT` (everything except direct). The router itself is `core` in `device=` and `ip=`
  - `/proxies?group=<name>&tab=providers` · `/devices?ip=` · `/rules?q=&tab=providers` · `/analytics?device=&days=` · `/logs?q=&level=` · `/diagnostics?host=&device=` · `/core?section=` · `/settings?section=cores|safety|devices|...`
- Device names: `useDeviceName()`. Several IPs with the same user-given name are ONE device.
- `useCanWrite()`: when false, hide controls that change the core.
- Persist per-screen UI state with `useUi('screen.key', fallback)`.
- Destructive or network-cutting actions: `await confirm({...})` stating the concrete consequence. State exact counts ("Закрыть показанные: 37").
- Every list that can exceed 60 rows: `VirtualList`. Budget: 3000 connections, 1500 nodes, 1000 rules, 1 s updates, no dropped input on a mid phone. Memoise rows (`memo`), derive with `useMemo`, never sort inside render of a row. Order must not jump under the finger: freeze order during latency tests and while the pointer is down on the list.
- States: loading skeleton shaped like content, empty (what goes here + action), error with retry, stale, filter with zero results, paused. All of them.
- Plain HTTP: no secure-context APIs. Use `copyText`, `uid`, `downloadFile`.
- No requests to third-party hosts, except where a task explicitly says so and only on a button press.

## Visual language
"Navigation instrument": calm paper (light) or graphite (dark) surfaces, thin lines, one ink accent for selection and actions, signal colours only for state. Dense but breathable, numbers tabular. No gradients, glows, blobs, coloured side borders, icon-in-coloured-circle, nested cards, uppercase labels with tracking, or walls of identical cards. Hierarchy comes from size, weight and space.
- Use tokens from src/styles/tokens.css only (no raw colours or font sizes; min 12px). `--c1..--c8` are for data series: `--c1` download, `--c2` upload everywhere.
- CSS: one file per feature, class prefix = feature (`prx-`, `con-`, `dev-`, `ovw-`, `ana-`, `rul-`, `log-`, `dgn-`). Mobile-first. Breakpoints 700px and 1100px (container queries welcome).
- Touch targets 44px on coarse pointers (`--ctl` does it). Nothing available only on hover. Swipe/long-press only as an extra. Long node names, IPv6 and 60-character domains must not break layout: test them.
- Flags in node names render through the bundled font automatically.
- Keyboard: everything reachable, visible focus, Escape closes. Icon-only buttons need labels. Colour is never the only signal.
- Phone: page already has a 50px top bar and a bottom tab bar. Page scroll only, no nested scrollers except sheets and consoles.

## Running
Mock core: `MOCK_CONNECTIONS=300 node mock/server.mjs` (port 9090, secret `demo`; being finished by core_api_engineer, appears at mock/). Dev: `npx vite --port <your port> --strictPort`, then open `http://localhost:<port>/?hostname=127.0.0.1&port=9090&secret=demo`. If port 9090 is taken by a colleague's mock, share it (state is shared) or run yours with MOCK_PORT.
Screenshots: node + playwright from node_modules with `executablePath` of the Chromium under ~/.cache/ms-playwright (find it). Sizes 390x844 (touch, dpr 2), 820x1180, 1440x900, light and dark. Save to /tmp/shots-<you>/, not into the repo. LOOK at them and fix what is ugly.
Before finishing: `npx tsc --noEmit` has no errors in your files, `npx vitest run` passes, no console errors. Put unit tests for non-trivial pure logic in tests/<feature>.test.ts. Do not run git commands (root commits). Do not start long-lived processes without killing them at the end.

## Real core for a final check
A real Mihomo v1.19.36 may run in the sandbox: http://127.0.0.1:19090, secret `test`, HTTP proxy on 127.0.0.1:17890 (`curl -x http://127.0.0.1:17890 https://example.org` makes connections and log lines). Small config with a same-named node in two providers and nested groups, in /tmp/mh. Check at least once that your screen works against it, read its log for errors. Do not restart or upgrade it.

A second dev server for the same project needs `npx vite --bypass-lock`.
