# Tech stack

tdmusic is a React SPA (Vite) at the repo root — no separate `api/` or `web/` apps.

## Frontend

| Area          | Choice                                                                               |
| ------------- | ------------------------------------------------------------------------------------ |
| Framework     | React 19                                                                             |
| Build         | Vite 8                                                                               |
| Language      | TypeScript 6.x                                                                       |
| Routing       | TanStack Router                                                                      |
| State         | Zustand                                                                              |
| i18n          | react-i18next (en default, zh)                                                       |
| UI            | MUI 9 + Emotion + Material Icons                                                     |
| Virtual lists | @tanstack/react-virtual                                                              |
| Markdown      | marked (Config Guides page)                                                          |
| Audio meta    | music-metadata                                                                       |
| IndexedDB     | Dexie (no raw `indexedDB` calls in app code)                                         |
| Shared kit    | tdkit → @smtsh/tdkit (GitHub Packages)                                               |
| Lint / format | oxlint + oxfmt via @smtsh/oxc-config (GitHub Packages)                               |
| Unit tests    | Vitest + Testing Library + jsdom                                                     |
| Coverage      | `@vitest/coverage-v8` (`npm run test:coverage`)                                      |
| E2E           | Playwright (`@playwright/test` 1.64.1)                                               |
| PWA           | vite-plugin-pwa (manifest + app-shell SW)                                            |
| Stale chunks  | [spa-update-notice](https://github.com/mengtaoxin/spa-update-notice) (hosted script) |
| Node          | see `package.json` `engines`                                                         |

Prefer MUI components and theme/`sx`; use CSS modules or `src/styles/` for local tweaks. No Vue, Nuxt, or Tailwind.

## PWA

Production builds register a service worker (`registerType: 'autoUpdate'`) and inject a web app manifest (`standalone`, theme `#0b1c22`, icons `/pwa-192.png` and `/pwa-512.png`). The worker precaches the app shell and falls back to `index.html` for client-side routes. It does not cache audio or `configs.json` — playable files stay in IndexedDB (`musicCache`), and the catalog stays on the app’s own config cache. The dev server does not register the worker. Options live in `src/lib/pwa/pwaOptions.ts`.

## Stale SPA chunks

After a deploy, open tabs can fail to load old hashed JS chunks. Startup renders the app first, then loads the hosted [spa-update-notice](https://spa-update-notice.smt.sh/update-required.js) script in the background (`src/lib/spaUpdateNotice.ts` → `install`) and wraps the router in `ChunkErrorBoundary` (which only forwards to the library). Auto-reload and the refresh UI live in that library. Options: `appName: tdmusic`, locale from `tdmusic.locale`.
