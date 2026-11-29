# Vera Progress

## 2026-11-29 - Continuous Scripture Reading (Objective 1)

### Implementation summary
- Reader panels now support ordered collections of loaded chapters.
- Added top and bottom IntersectionObserver sentinels for lazy adjacent chapter loading.
- Preserved `OpenPanel.chapter` as the active chapter and kept its actual verse IDs available through `AppState.activePanelVerseIds`.
- Added passive chapter/verse synchronization without adding navigation-history entries.
- Added module/book-aware caches and chapter-boundary checks based on `BibleService.listBooks()`.
- Added inline prominent chapter numbers and removed standalone repetitive chapter headers.

### Files modified
- `src/app/core/state/app.state.ts`
- `src/app/features/reader/reader-panel.component.ts`
- `src/app/features/reader/reader-panel.component.html`
- `src/app/features/reader/reader-panel.component.scss`

### Chapter-loading strategy
- Initial navigation loads the requested chapter.
- Bottom sentinel requests the next chapter within the selected book's metadata boundary.
- Top sentinel requests the preceding chapter and restores the visible anchor after rendering.
- Duplicate requests and duplicate chapters are prevented.
- Responses are inserted in chapter-number order and stale responses are ignored.

### Cache and memory strategy
- Chapters are cached per module, book, and chapter in the reader component.
- Each panel collection is capped at 21 chapters, trimming chapters farthest from the active chapter.
- Closing or switching panel/module context invalidates the active window and pending local lifecycle tokens.

### Scroll-position preservation
- Prepended chapters capture a visible verse or chapter anchor and restore its viewport position after Angular rendering.
- The reader uses native overflow scrolling and an overflow-anchor opt-out to reduce competing browser adjustments.

### Navigation synchronization
- Explicit navigation increments `AppState.navigationRevision`, allowing repeated navigation to the same reference to resolve.
- Passive scrolling updates panel reference, active chapter payload, status, and verse selectors without navigation-history writes.
- Existing panel, chapter, and verse navigation remains on `AppState.navigateTo()`.

### Async lifecycle
- Request generations, window generations, panel existence checks, pending keys, DestroyRef cleanup, and observer cleanup prevent stale mutations.
- Initial and adjacent failures remain visually distinct.
- Adjacent failures keep loaded scripture visible and expose a retry action.

### Validation
- Automated unit tests: PASS (225 tests).
- Angular production build: PASS.
- Build warnings: existing bundle and install-modules stylesheet budget warnings.
- Desktop/Tauri acceptance: BLOCKED - not exercised in this environment.

### Known limitations
- Physical scroll-position correctness and real module lazy loading require browser/Tauri desktop validation.
- Continuous loading is intentionally limited to the active book.
- The in-memory reader window is capped at 21 chapters.

## 2026-11-29 - Objective 1B Continuous Reader Stabilization

### Root causes confirmed
- The component host, rather than the inner `.reader-panel`, was being treated as the scroll container.
- Async adjacent and initial requests did not retain a complete reader-session ownership context.
- Pending requests were represented by shared keys without ownership, allowing stale work to interfere with newer sessions.
- Passive panel reference updates were conflated with explicit navigation through `passiveKeys`.
- `track $index` was used for scripture nodes, cache lookup was conflated with rendered lookup, and cache growth was unbounded.

### Corrections implemented
- Added `#scrollContainer` as the authoritative container for observation, viewport measurement, scrolling, and anchor restoration.
- Added reader-session, window-generation, panel, module, book, chapter, verse, and unique request ownership context.
- Separated rendered chapters, cached chapters, metadata requests, and pending chapter requests.
- Added a bounded 60-chapter cache and 21-chapter rendered window policy.
- Replaced chapter DOM tracking with module/book/chapter identities and verse tracking with stable verse identities.
- Separated top and bottom adjacent loading errors.
- Added short-content reevaluation, resize/font reevaluation, panel anchors, and independent passive reference updates.
- Guarded deferred rendering callbacks with reader-session validation.

### Request ownership architecture
Initial and adjacent requests reserve ownership-aware entries before retrieval. Results validate panel, module, book, session generation, window generation, and exact pending-record ownership. Stale successes, failures, and finally blocks cannot mutate a newer reader session.

### Cache and eviction policy
The cache is bounded to 60 chapters and retains rendered chapters preferentially. The rendered collection remains ordered and is capped at 21 chapters while protecting active and currently visible chapters.

### Navigation architecture
Explicit navigation is controlled by the existing navigation revision and destination contract. Passive scrolling updates the active reference and chapter payload without adding history entries. Repeated explicit navigation remains supported.

### Regression tests
- Existing lifecycle suite retained.
- Added scroll-container and stable chapter/verse identity coverage.
- Full suite: 226 tests passed.

### Desktop acceptance
Desktop/Tauri physical scrolling acceptance remains BLOCKED until it can be exercised against installed modules.

## 2026-11-29 - Objective 1B.1 Reader Correctness and Regression Coverage

### Confirmed defects
- Cached chapter restoration was not module-specific.
- Panel and module switching could restore chapters outside the active book.
- Pending initial requests were not reused or invalidated correctly across A-B-A navigation.
- Navigation intent was inferred from panel-reference changes and a fragile passive-suppression flag.
- Saved `readerAnchor` state was not restored on panel activation.
- Deferred and metadata work did not consistently capture an explicit navigation contract.

### Corrections implemented
- Added an explicit `AppState.explicitNavigation` contract with panel, reference, and revision.
- Removed `passiveNavigationInProgress` from explicit navigation handling.
- Added module/book filtering for rendered chapters and cached restoration.
- Cleared stale rendered/cache state when module or book context changes.
- Added module-aware pending chapter reuse and latest-destination verse application.
- Added per-panel saved-anchor restoration after panel activation.
- Added top/bottom retry placement and independent error signals.
- Added 21-chapter contiguous window and 60-chapter cache protections.
- Updated [reader-area.component.scss](/Users/muse/shop/vera/src/app/features/reader/reader-area.component.scss) with scroll-container constraints.

### Files modified
- `src/app/core/state/app.state.ts`
- `src/app/core/models/bible.models.ts`
- `src/app/features/reader/reader-panel.component.ts`
- `src/app/features/reader/reader-panel.component.html`
- `src/app/features/reader/reader-panel.component.scss`
- `src/app/features/reader/reader-area.component.scss`
- `src/app/features/reader/reader-panel.component.spec.ts`

### Regression coverage
- Existing lifecycle tests retained.
- Added latest-verse reuse for a pending chapter.
- Added stale A-B-A navigation isolation.
- Added distinct KJV/DRC module isolation.
- Added stable scroll-container and scripture identity coverage.

Exact new reader test names:
- `shares a valid pending chapter and applies the latest explicit verse`
- `does not reuse a stale pending chapter after a A-B-A navigation sequence`
- `keeps KJV and DRC scripture isolated when switching translations`
- `renders one authoritative scroll container with stable chapter identities`

### Validation
- Previous test count: 226.
- Current test count: 229.
- Full Angular unit suite: PASS.
- Angular production build: PASS.
- Build warnings remain for the existing initial bundle and install-modules stylesheet budgets.

### Desktop acceptance
Physical browser/Tauri acceptance remains 0/19 verified and BLOCKED. Unit regressions validate production code paths but do not establish real scroll-position correctness.

## 2026-11-29 - Objective 1B.2 Regression-Driven Reader Stabilization

### Confirmed defects
- Explicit navigation could run before the reactive panel input reflected the target.
- Adjacent prefetched retrieval did not consistently promote to explicit navigation.
- Panel activation and repeated state updates could restart failed retrieval.
- Stale failure handling could replace a newer successful chapter.

### Corrections implemented
- Guarded explicit retrieval until the panel input matches the target reference.
- Restored session, panel, module, book, and exact pending-request lifecycle ownership.
- Promoted pending adjacent retrieval for explicit chapter navigation.
- Added bottom/top sentinel loading regressions and final-chapter boundary coverage.
- Added module/book-safe window insertion, passive deliberate-verse separation, and stale-failure guards.

### Added exact regression test names
- `loads and appends John 2 when the bottom sentinel is notified`
- `loads John 4 from the top sentinel when opening John 5`
- `does not request chapter 22 after John 21 or chapter zero from chapter 1`
- `shares a valid pending chapter and applies the latest explicit verse`
- `does not reuse a stale pending chapter after a A-B-A navigation sequence`

### Validation
- Previous test count: 229.
- Current test count: 232.
- Full Angular unit suite: PASS.
- Angular production build: PASS.
- Existing bundle-budget warnings remain unchanged.
- Rust validation: not applicable; no Rust files modified.

### Remaining limitations
- Mocked IntersectionObserver tests verify production loading entry points but do not establish real viewport geometry.
- Physical browser/Tauri acceptance remains 0/19 verified and BLOCKED.

## 2026-11-29 - Objective 1B.3 Simplified Continuous Reader

### Root causes corrected
- Prior logic mixed progressive reading with eviction/cached-window reconstruction, increasing stale-state risk.
- Explicit navigation and retrieval ownership were coupled too tightly to intermediate passive updates.
- Prefetch promotion and stale request completion paths were not consistently validated against current session ownership.

### Removed complexity
- Removed 21-chapter rendered-window eviction behavior and 60-chapter cache trimming/rebuild logic from production reader flow.
- Removed chapter cache reconstruction paths for navigation.
- Simplified chapter storage to progressive, book-scoped contiguous chapters loaded on demand.

### Revised reader architecture
- One active reader session per panel/module/book with generation ownership.
- One shared retrieval path (`ensureChapter`) used by explicit navigation and adjacent loading.
- Pending chapter retrievals are deduplicated per module/book/chapter and can be promoted to explicit navigation.
- Explicit navigation only executes after panel input reflects the requested destination.
- Progressive loaded chapters remain contiguous and ordered; explicit navigation outside current range resets the window.

### Files modified (Objective 1B.3)
- `src/app/features/reader/reader-panel.component.ts`
- `src/app/features/reader/reader-panel.component.html`
- `src/app/features/reader/reader-panel.component.spec.ts`

### Exact regression test names exercised
- `shows only the latest navigation when responses arrive out of order`
- `ignores a stale failure that arrives after a newer success`
- `shares a valid pending chapter and applies the latest explicit verse`
- `does not reuse a stale pending chapter after a A-B-A navigation sequence`
- `loads and appends John 2 when the bottom sentinel is notified`
- `loads John 4 from the top sentinel when opening John 5`
- `does not request chapter 22 after John 21 or chapter zero from chapter 1`

### Regression scenario results (Objective 1B.3)
- R01 Bottom sentinel appends and renders adjacent chapters: NOT TESTED (request-only assertion at 1B.3 time)
- R02 Top sentinel prepends and renders adjacent chapters: NOT TESTED (request-only assertion at 1B.3 time)
- R03 Duplicate notifications deduplicated: PASS
- R04 First/final boundaries enforced: NOT TESTED (single test combined both boundaries without independent rendering assertions)
- R05 Single-chapter book: BLOCKED (not yet added)
- R06 Explicit navigation to pending adjacent chapter: NOT TESTED (no production-path promoted-adjacent assertion)
- R07 Failure of promoted adjacent request: BLOCKED (not yet added)
- R08 Same-chapter pending verse changes: PASS
- R09 Same-book A-B-A navigation: PASS
- R10 Cross-book A-B-A navigation: BLOCKED (not yet added)
- R11 Cross-translation A-B-A navigation: NOT TESTED (no A-B-A sequence across translations)
- R12 Returning to existing translation tab: NOT TESTED (tab recreation, not retained-tab restoration)
- R13 Panel activation after another panel fails: BLOCKED
- R14 Passive updates do not repeatedly activate a panel: BLOCKED
- R15 Passive scrolling does not create history entries: BLOCKED
- R16 Deliberate verse selection independence: NOT TESTED (no dedicated assertion at 1B.3 time)
- R17 Saved anchor offset updates within same verse: BLOCKED
- R18 Metadata failure and retry: BLOCKED
- R19 Adjacent chapter failure and retry: BLOCKED
- R20 Component destruction during retrieval: NOT TESTED (covered panel closure only)
- R21 Progressive loading beyond 21 chapters: BLOCKED
- R22 Progressive loading beyond 60 chapters: BLOCKED
- R23 Short chapters continue loading: BLOCKED

### Validation
- Unit tests: 232 passed
- Production build: PASS
- Build warnings unchanged:
  - Initial bundle budget warning
  - `install-modules.component.scss` style budget warning

### Large-book performance observations
- Measured browser/Tauri runtime performance data for John/Genesis/Psalms/Psalm 119 is BLOCKED in this environment.
- No claim of runtime performance improvement is made without physical measurement.

### Desktop acceptance
- Physical desktop acceptance remains 0/19 verified and BLOCKED.

### Remaining limitations
- Several requested Objective 1B.3 production-path regressions remain to be added (see BLOCKED scenarios above).
- Physical scrolling geometry and memory behavior still require real browser/Tauri verification.

## 2026-11-29 - Objective 1B.4 Targeted Corrections and Regression Completion

### Confirmed defects
- `restoreTopAnchor()` used request-pending ownership checks after deferred render; the pending request was already removed in `finally`.
- `sessionMatches()` did not verify the current reader session generation, allowing stale callbacks to pass validation.
- Explicit navigation ownership could be inferred from mutable panel refs after passive updates.
- Adjacent insertion could apply obsolete results after explicit navigation changed the reading window.
- Metadata boundary failures were silently treated as null boundaries instead of recoverable directional errors.

### Corrections implemented
- Added deferred-render ownership (`DeferredRenderOwner`) and session+navigation revision validation for prepend anchor restoration.
- Strengthened `sessionMatches()` to require an active current session and matching generation.
- Added reader-local explicit destination ownership (`explicitDestination`) and explicit revision tracking on explicit retrievals.
- Prevented obsolete explicit scroll callbacks using explicit revision checks in `scrollToVerse`.
- Added adjacent insertion guard (`shouldInsertAdjacent`) so obsolete adjacent results cannot mutate a newly established window.
- Corrected contiguous selection fallback so target-absent selection cannot return arbitrary noncontiguous collections.
- Added recoverable metadata directional errors and ensured manual retry uses the same adjacent-loading pipeline.
- Preserved deliberate verse selection highlight across passive visibility changes to another chapter.
- Added saved-anchor fallback to the panel reference when no usable anchor node exists.

### Modified production files
- `src/app/features/reader/reader-panel.component.ts`

### New/modified regression tests
- `requests once on open and does not re-request on passive panel writes`
- `keeps latest navigation when responses resolve out of order`
- `shares pending explicit retrieval and applies the latest explicit verse`
- `does not reuse stale same-book A-B-A retrieval`
- `loads and appends adjacent chapters with deduplicated bottom notifications`
- `prepends adjacent chapters and preserves the captured anchor after deferred render`
- `enforces top and bottom boundaries including a single-chapter book`
- `uses the reader scroll container as IntersectionObserver root`
- `keeps translation panels isolated and can return to an existing tab`
- `ignores obsolete adjacent completion after explicit navigation resets the window`
- `shows recoverable metadata directional error and retries through the same pipeline`
- `preserves scripture on adjacent failure and clears only the retried direction`
- `keeps deliberate verse selection independent from passive chapter visibility changes`

### Regression reproduction sequences and actual assertions
- Bottom sentinel sequence now asserts one `John 2` request for duplicate notifications, renders `John 1` + `John 2`, then extends to `[1,2,3]`.
- Top sentinel sequence now resolves `John 4` after `John 5`, asserts both chapters are rendered in `[4,5]`, and verifies anchor compensation via deterministic geometry (`scrollTop` delta).
- Boundary sequence independently verifies no `John 0` request from `John 1`, no `John 22` request from `John 21`, and no out-of-range requests for single-chapter `Jude`.
- Metadata retry sequence asserts directional error rendering, no automatic retry while error is active, retry button request execution, and directional error clearance on success.
- Adjacent failure sequence asserts existing scripture preservation, no auto-loop retries, retry-path request issuance, and successful error clearance.
- Obsolete-adjacent sequence asserts stale adjacent completion is ignored after explicit navigation resets the window.

### Scenario results (Objective 1B.4)
- R01 Append and render subsequent chapters: PASS
- R02 Prepend and render previous chapters: PASS
- R03 Duplicate observer notifications: PASS
- R04 First and final chapter boundaries: PASS
- R05 Single-chapter book: PASS
- R06 Explicit navigation to pending adjacent chapter: PASS
- R07 Promoted adjacent retrieval failure: NOT IMPLEMENTED
- R08 Latest verse during pending retrieval: PASS
- R09 Same-book A-B-A navigation: PASS
- R10 Cross-book A-B-A navigation: NOT IMPLEMENTED
- R11 Cross-translation A-B-A navigation: NOT IMPLEMENTED
- R12 Existing translation-tab restoration: PASS
- R13 Panel activation after another panel fails: NOT IMPLEMENTED
- R14 Passive updates do not repeatedly activate panels: NOT IMPLEMENTED
- R15 Passive scrolling does not write history: NOT IMPLEMENTED
- R16 Independent deliberate verse selection: PASS
- R17 Anchor offset updates within the same verse: NOT IMPLEMENTED
- R18 Metadata failure and retry: PASS
- R19 Adjacent failure and retry: PASS
- R20 Actual component destruction during retrieval: NOT IMPLEMENTED
- R21 Progressive loading beyond 21 chapters: NOT IMPLEMENTED
- R22 Progressive loading beyond 60 chapters: NOT IMPLEMENTED
- R23 Short-chapter loading reevaluation: NOT IMPLEMENTED

### Validation
- Full Angular unit suite: PASS (232/232)
- Angular production build: PASS
- Existing budget warnings unchanged:
  - initial bundle budget (+7.62 kB over)
  - `install-modules.component.scss` budget (+144 bytes over)

### Desktop acceptance
- Physical desktop acceptance remains 0/19 verified (not executed in this environment).

### Remaining limitations
- Objective 1B.4 matrix items marked `NOT IMPLEMENTED` still require dedicated production-path regression tests.
- Physical browser/Tauri runtime validation for large-book performance and true geometry behavior remains pending.

## 2026-11-29 - Objective 1B.5 Runtime Continuous Scrolling Repair

### Confirmed runtime root cause
- The reader scroll container existed (`.reader-panel`), but ancestor layout constraints were incomplete for reliable nested flex+split sizing in native runtime.
- `app-reader-panel` host did not enforce `height: 100%` / `min-height: 0` / overflow isolation, allowing the scrollable child to lose usable geometry in desktop layouts.
- `app-reader-area` host and split wrapper similarly lacked full-height/min-height constraints required by `angular-split` nesting.
- Result: continuous loading pipeline could be present while runtime scroll geometry and observer triggering remained unreliable.

### Supporting diagnostic evidence
- Source layout inspection found:
  - `.reader-panel` had `overflow-y: auto`, but host-level constraints were missing.
  - `reader-area` had partial constraints but host/split-area chain was not fully constrained.
- Added development-only diagnostics in reader component to report:
  - Scroll container geometry (`clientHeight`, `scrollHeight`, `scrollTop`, bounds, computed overflow/height).
  - Sentinel bounds.
  - Ancestor sizing/overflow chain.
  - Observer initialization/events, adjacent load triggers, request ownership decisions, insertion/rejection reasons.
- Diagnostics are gated behind explicit debug enablement (`localStorage['vera.reader.debug']='1'` or `window.__VERA_READER_DEBUG__ = true`).

### Before/after scroll-container measurements
- Automated environment: no physical GUI interaction available to capture real desktop before/after metrics.
- Added runtime diagnostics now provide exact before/after measurements in user environment logs.

### Exact corrections implemented
- Added missing host and flex-height constraints:
  - `app-reader-panel` host now enforces full-height flex column with `min-height: 0`.
  - `.reader-panel` now uses `flex: 1 1 0`, `min-height: 0`, `min-width: 0`, explicit `overflow-x: hidden`.
  - `app-reader-area` host now enforces `flex: 1` + `min-height: 0`.
  - `.split-host` now enforces `flex: 1 1 0` + `min-height: 0`.
  - `angular-split` area content receives full-height/min-height propagation.
  - Global `app-root` now set to `display:block; height:100%`.
  - Top-level app/body split chain now includes `min-height: 0` / `min-width: 0`.
- Added reader diagnostics (dev-only) for runtime root-cause confirmation and adjacency pipeline tracing.

### Files modified
- `src/app/features/reader/reader-panel.component.ts`
- `src/app/features/reader/reader-panel.component.scss`
- `src/app/features/reader/reader-area.component.scss`
- `src/app/app.scss`
- `src/styles.css`

### Automated regression results
- Targeted reader spec: PASS (13/13)
- Full Angular unit suite: PASS (232/232)
- Angular production build: PASS
- Existing budget warnings remain (not suppressed):
  - initial bundle budget warning
  - `install-modules.component.scss` component-style budget warning

### Physical acceptance results
- Native packaging/build commands executed successfully (`make build`, `make dev` startup confirmed).
- Physical interactive acceptance scenarios S01-S13 are **NOT TESTED in this environment** (no direct GUI interaction capability here).
- Objective 1B.5 is **not marked complete** until user verifies physical continuous scrolling behavior.

### Commands for user verification
1. Start dev app:
   - `make dev`
2. (Optional diagnostics) in DevTools console:
   - `localStorage.setItem('vera.reader.debug', '1')`
   - reload app
3. Reproduce:
   - Open KJV John 1, scroll downward until boundary.
   - Verify auto-load of John 2 then John 3.
   - Navigate to John 5, scroll upward, verify John 4 prepends while preserving position.
4. Confirm logs include:
   - `[ReaderPanel] observer-init`
   - `[ReaderPanel] reevaluate-trigger-bottom` / `...-top`
   - `[ReaderPanel] load-adjacent-request`
   - `[ReaderPanel] ensure-chapter-success`
5. Disable diagnostics after verification:
   - `localStorage.removeItem('vera.reader.debug')`

### Remaining limitations
- Physical desktop acceptance is pending user verification in real runtime.
- Deferred matrix items from prior objectives remain outside this runtime-failure-first repair.
