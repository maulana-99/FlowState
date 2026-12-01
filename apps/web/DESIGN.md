# FlowState — Termix-style workspace

## Direction and authority

The owner explicitly selected https://demo.termix.site/ and requested closer adoption, not another interpretation of a generic dark dashboard. The live reference was inspected at desktop size: full-height narrow icon rail, persistent contextual library, flush bordered panels, compact monospace type, blue-grey surfaces, purple selection and nearly square controls. This supersedes the previous padded, system-sans Termix/Coolify interpretation. Preserve FlowState's own mark, content and working forge features; do not copy Termix branding or invent its server-management features.

This is an operating interface, not a marketing page. Compact task hierarchy and data visibility take precedence over ornamental cards, oversized headings, floating navigation or animation. No gradients, glass, glow, decorative illustrations or simulated activity.

## Composition

- A 44px full-height rail contains the FlowState home button, Repositories, Inbox, CLI access, installation administration (admin only), and Docs. Desktop icons have accessible labels and native title tooltips. Narrow screens show small visible labels. Logout and the account initial sit at the bottom. The rail scrolls on short viewports so every action remains reachable.
- The repository library is 244px (220px below 1200px), with a compact title, local search, owner/role metadata and account footer. It remains visible while a repo is open so switching repositories does not require returning to the inventory. The active entry is indicated by background, a fine purple edge and `aria-current`.
- A 42px task toolbar names the actual destination or selected `owner / repo`. Workspace navigation stays in-page and retains the memory-only session. The home control is a button, not a page reload.
- The repository overview uses a flush summary strip, quick actions, repo inventory and a contextual CLI/workspace column. Counts come only from the loaded repositories and token metadata: total, owned, shared and tokens. No fabricated uptime, health, recent activity or repository statistics. The clone example uses an accessible loaded repo and contains no credentials.
- Lists are the default; grid remains available. The repository creation form appears only after Repo baru. Local search, clearing an empty filter, roles, owner/name distinction, default branches and empty states remain available.
- An open repository retains Code, Pull requests and owner-only Settings. Settings separates Collaborators from Branches. The existing tree, preview, PR and branch-rule behaviors remain intact.

The repository overview is implemented in `src/components/RepositoryOverview.tsx`; session, API and application state remain in `src/app/page.tsx`. Canonical styling is `src/app/globals.css`; shared icons are `src/components/Icon.tsx`.

## Tokens and typography

| Role | Value |
| --- | --- |
| Canvas | `#282c34` |
| Rail/library/fields | `#21252b` |
| Hover/raised surface | `#2f343d` |
| Separators | `#3d414b` |
| Primary text | `#d7dce5` |
| Secondary text | `#abb2bf` |
| Muted text | `#a0a9b8` |
| Purple selection/action text | `#cd9bff` |
| Selection background | `#a855f71a` |
| Keyboard focus | `#61afef` |

The canvas, sidebar and separator colors match the inspected reference. Text/selection colors are lightened for readability. A shared local JetBrains Mono variable font supplies UI and code typography, matching the live reference's typeface. UI is generally 10–12px, page titles 16–22px; controls use 2px corners and thin borders rather than rounded cards. Primary actions use a purple outline/tint, not a saturated solid slab. Auth, docs, settings, invitations and PRs inherit the same language.

`public/fonts/jetbrains-mono-latin-variable.woff2` is the unmodified Latin variable font served by the reference at `https://demo.termix.site/assets/jetbrains-mono-latin-wght-normal-B9CIFXIH.woff2`. It is redistributed under SIL OFL 1.1 with `public/fonts/OFL-JetBrainsMono.txt`, obtained from the Google Fonts JetBrains Mono directory. The font is served locally with `font-display: swap`; there are no runtime third-party font requests or new package dependencies. The Docker runtime stage copies `public/` as well as Next's standalone/static output so the font and its license are included. Cascadia Code, Consolas and generic monospace are fallbacks.

## Responsive and input behavior

At <=1200px the overview's contextual column moves below the inventory, becoming two panels side by side. At <=900px summary cells form two columns. At <=760px the library collapses, but inventory search and visibly labeled rail navigation remain available. At <=540px quick actions and contextual panels stack. Explorer stacks navigation and preview on narrow screens rather than hiding the tree. Names, role metadata and notices wrap; code scrolls inside its own pane. The account panel remains focused and usable at 320px.

Use native buttons, inputs, selects and form validation. Focus rings, reduced motion, forced-colors treatment and scrollable code remain. Short-height rail overflow must be checked independently of ordinary mobile width. This is not an accessibility-conformance claim.

Branch, repository allowlist and expiry controls retain native select semantics with an inset decorative arrow and reserved trailing space. Browsers supporting `appearance: base-select` get a matching popup; others retain the OS picker. No custom combobox or dependency is introduced.

## Preserved contracts

No backend/API/schema or credential-storage changes. Sessions and PAT values stay in React memory. Setup validation, bootstrap clearing/recovery, token restrictions, revocation warnings and once-only disclosure remain unchanged. A clipboard failure must not hide a secret. Auth shows one active flow at a time; failed installation status exposes retry rather than guessing setup versus login.

Prism 1.30.0 remains a lazy tokenizer that returns React text nodes, never HTML injection. Existing unknown-language, 32KiB input and 6000-token fallbacks remain. Repository content is never executed. Copy/download acts only on loaded UTF-8 previews. Clone uses the custom `flow` CLI, not Git; ZIP remains unavailable.

`DocsContent` is shared between the in-place Docs destination and public `/docs`. Workspace navigation must not link to `/docs` because leaving the page drops its session. Existing Motion wrappers remain bounded and reduced-motion-aware; no new animation feature or package is introduced. The unused legacy RepositoryFolder component remains untouched.

## Verification and integration boundary

Run `npm run build` from `apps/web`, plus the existing native Node request/account tests. Inspect actual login, repo list/grid/filter/composer, explorer, CLI, PR/settings and docs at desktop and narrow widths using clearly synthetic data when no backend is provisioned. Also check short landscape viewports and keyboard access to Logout. Synthetic browser checks are frontend evidence, not real-backend E2E or production acceptance.

The design branch starts at `7cd50ab` from the pending protected-branches PR #14, not the older main UI. Integration depends on that PR; do not accidentally include its migrations/backend changes as part of this visual delta. No deployment or migration is authorized.

Rollback: revert only this frontend/design/font delta. Preserve prior protected-branch, API, migration and deployment work. Do not reset the worktree or delete branches.
