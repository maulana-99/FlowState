# FlowState — flat developer workspace

## Direction and authority

The owner requested a full frontend redesign using Termix and Coolify as references, replacing the earlier Finder/smoky-glass direction. Dockge, VS Code and One Dark Pro were rejected as design references. “Rezoframe” is the owner's label for the direction, not a verified industry classification. Reference research is local-only under ignored docs/ui-preview/; this file remains usable on a fresh clone.

## Composition

Edge-to-edge workbench with a compact identity/context header, explicitly labeled icon rail, contextual repository library, and main task canvas. No hover-expanded rail or glass overlays. Only real destinations are exposed: Repositories and CLI access. Opening a repository replaces the library with its existing nested file explorer and preview. No new terminal, monitoring, collaboration, history, tabs or deployment features are implied.

Repositories initially use a compact list; grid remains available. Both show actual name, owner and default branch. Search remains local metadata filtering, including the mobile search. Repo creation remains disclosed by Repo baru. Repository illustrations are now simple static glyphs, not animated Finder folders. Empty, loading, error and retry states retain their existing behavior.

Auth retains one focused form, now a solid bordered panel with a small repository mark and restrained purple accent. Setup keeps its operator bootstrap field/instructions and uncertain-outcome recovery. CLI access retains its separate explanation, form, once-only secret disclosure and token inventory; the controls use a bounded solid surface.

## Tokens and responsive behavior

Canonical rules: src/app/globals.css. Canvas #12141b, surface #191b23, borders #30323e, text #ececf1, secondary #c8c9d3, muted #a3a5b5, accent #c4a4ff. Primary action uses #7541ce with white text. Solid neutral planes and fine separators replace blur, gradient backdrops and luminous folder illustrations. Small 4–7px corner radii, compact header and rows. System sans for UI and existing local monospace for code/paths; no external font or dependency added.

The library collapses at <=760px while search and explicitly labeled rail remain available. Explorer stacks file navigation and preview; it does not hide the file list. Names and notices wrap; code scrolls inside its own pane. Native controls, keyboard focus, reduced-motion and forced-colors handling remain. This is not an accessibility-conformance claim.

## Dropdown controls

Branch, repository allowlist and token expiry share solid bordered selects, monospace values, purple focus/selection and a decorative arrow inset 16–17px from the right edge. A wrapper reserves 42px trailing space; the branch control also includes a decorative branch icon. Native select semantics and change handlers remain unchanged. Browsers supporting `appearance: base-select` also receive styled option popups; other browsers retain their OS picker. No custom combobox keyboard implementation or dependency is introduced.

## Code preview colors

Text previews get editor-style token colors for TS/TSX/JS/JSX, JSON, CSS, HTML/SVG, Markdown, shell, Rust, Go, YAML and TOML. Prism 1.30.0 (owner-requested dependency) tokenizes only; output is React text nodes, never HTML injection. Prism auto-highlighting is disabled (`Prism.manual = true`). The highlighter chunk loads lazily; failure, unknown extensions, >32 KiB content or >6000 tokens fall back to plain text. The 32 KiB input cap bounds work but is not a measured worst-case CPU guarantee. Repository content is never executed.

## Copy and download

File actions copy or download the same UTF-8 text as the loaded preview, without syntax markup. They are not available for binary, oversized or failed previews. The preview is branch-based, not pinned to the tree's HEAD. The repo header exposes the CLI clone command without origin or credentials; the operator configures those separately. ZIP download is not available.

## Documentation

One static guide (`DocsContent`) is shown two ways: a **Docs** rail destination inside the workspace (in-place view, wide canvas without the repository library, so the in-memory session survives) and a public `/docs` route linked from login. The workspace does not link to `/docs` because leaving the page would drop the session. Content covers only shipped behavior and states current limits (owner-only repos, limited PR commands, no ZIP). Command examples read tokens via hidden input; never put a real token in examples. Keep it in sync with the CLI/server when behavior changes.

## Preserved contracts

No backend/API/schema/credentials-storage changes. Bearer session and PAT values remain React-memory-only. Setup validation, bootstrap header/clearing/recovery, PAT limits and once-only disclosure stay unchanged. Existing browser/account limitations are not closed by visual redesign. Resource/security/production gates remain separate.

Existing Motion for React dependency and supporting motion wrappers remain, respecting reduced motion; no dependency migration or new animation feature is part of this change. The old RepositoryFolder component remains unused for now rather than being removed incidentally.

## Verification boundary

Run npm run build from apps/web and the existing native Node request/account tests from the repository root. Verify rendered login, repositories (list/grid/filter/composer), explorer and CLI access at desktop and narrow widths with clearly synthetic API fixtures when backend services are not provisioned. Synthetic fixtures are visual/frontend evidence, not backend E2E. Record actual results separately; these instructions are not a claim that checks ran.

Rollback: revert only the redesign diff in page.tsx, globals.css and this document; do not reset the whole worktree or revert earlier approved work. No deployment is authorized by this document.
