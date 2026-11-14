# FlowState — smoky glass workspace

## Visual authority

The user rejected a recoloring of the old two-column dashboard and supplied a dark Finder/macOS-style reference: narrow icon rail, translucent library sidebar, dark open canvas, folder representations and restrained typography. The user explicitly requested glass/transparency. This supersedes the initial ice-blue split-screen proposal.

## Composition

User subsequently requested an edge-to-edge full-page workspace: no outer margin, centered width cap, rounded frame or window shadow. Smoky transparency stays in the full-viewport shell and sidebar, not independent dashboard cards. A shared header carries identity and workspace context. For login/setup the user supplied a separate reference: a single centered smoked-glass card on a near-black light-wash backdrop, decorative folder emblem, centered short title and restrained emerald accents. No workspace header, footer/tagline clutter, fake progress steps, marketing hero or terminal. Login has only username/password and “Masuk” (accessible name “Masuk ke FlowState”); first-owner setup retains its required bootstrap field and instructions. This card is specific to auth and does not restore an outer floating frame around the full-page workspace.

Authenticated layout: narrow icon rail / repository library / work canvas. The rail exposes only real destinations: repositories and CLI access. Sidebar search filters local repository metadata without new API calls; the same filter is available on mobile. The primary screen has folder grid/list views, with repo creation disclosed by “Repo baru” instead of an always-visible form. Empty results distinguish no repositories from a filter miss.

Selecting a repository replaces the library with a persistent nested folder/file list and preview workbench. Root stays visible; folders expand inline on demand and keep their expansion/preview when another file is selected. Nested requests are cached per branch, cancellable, and have inline loading/error/retry. A folder response with a changed HEAD clears cached tree/preview and reloads the root with notice; retry retains a focusable button while loading and returns focus to its folder on success. This detects changes on directory reads, not an atomic immutable-snapshot or live-update guarantee across branch-based API requests. No eager full-repo traversal or new endpoints. Use native nested lists/disclosure buttons with aria-expanded, not an incomplete ARIA tree widget. Desktop has files on the left and code on the right; narrow widths stack these areas without hiding the folder panel. CLI token creation and revocation live on a separate destination, not alongside repositories. User drafts and generated secrets remain in React memory as before; navigation is not credential storage.

## Material and tokens

Canonical tokens and responsive rules: `src/app/globals.css`.

- Neutral charcoal desktop; window `rgba(15,16,20,.62)` with backdrop blur and a solid fallback.
- Internal white highlights/dividers at low opacity; grayscale surfaces with no colored glow.
- Foreground `#f0f0f2`, secondary `#c5c5cb`, muted `#a0a0a9`; pale-blue keyboard focus, restrained red/green feedback.
- Content plane is translucent dark; code remains opaque `#0e0f13` for prolonged reading.
- System sans for interface text and installed monospace for code/identifiers. No network fonts. The user explicitly authorized Motion for React as the animation dependency.
- Native-style folder glyph is an authored decorative 64px SVG with per-instance paint IDs, not an image asset or product-data claim.

At <=760px the library sidebar collapses, search stays available in main content, rail remains usable and explorer stacks. At <=420px repository grid uses one column. Lists, names, alerts and tokens wrap; code scrolls within its own panel. Every control uses native buttons/input/select and visible focus. Respect reduced motion and forced colors.

## Motion

User requested the repository-folder glyph closed at rest, opening and lifting decorative sheets on hover/focus, plus restrained supporting animation. The user subsequently required Motion for React (`motion/react`), superseding the CSS-only implementation. A shared `LazyMotion`/`domAnimation` provider and native `m` elements drive folder variants: the front folds down and spring-driven papers fan upward. No request or real file-content preview is triggered by hovering. Fine-pointer hover and keyboard focus share the effect. Touch and click still immediately open the repo, with no extra tap or hover dependency.

Supporting Motion elements cover the selected-rail marker, view/composer arrival, nested-list/chevron expansion, filename/code arrival and button press feedback (120–180ms). Folder springs use stiffness300/damping30/mass0.8; close duration180ms. No competing spatial CSS keyframes/transitions, loops, scroll choreography, persistent will-change, or artificial loading delays. Content is visible without animations. A `useSyncExternalStore` media subscription updates a shared reduced-motion context live (conservative SSR default); `MotionConfig` and explicit still variants remove movement, with CSS safety guards. The folder stays closed while focus/selection/chevron state and native controls remain meaningful. No delayed exit mounts of forms, credentials or file content. Measured Next production route First Load JS increased from110kB to157kB (approximately47kB/43%). `LazyMotion` selects `domAnimation` features but imports them synchronously; this is not deferred feature loading. This is the measured cost of the explicitly requested library, not a frame-time or performance certification.

## Behavior and verification boundaries

API paths, Bearer sessions, bootstrap handling, native validation, uncertain-setup recovery and once-only PAT disclosure remain unchanged. Logout revocation UX and login-abuse limiting are deferred; no security closure from visual work.

Verify production build, existing request/account tests, and real setup/login browser E2E when provisioned. Separately inspect desktop/mobile visual states with explicitly synthetic API fixtures; these screenshots are not backend evidence. Check repository/token navigation, on-demand composer, search and grid/list switching. This is not an accessibility-conformance or production-readiness certification.
