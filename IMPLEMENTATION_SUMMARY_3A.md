# Objective 3A Phase 1 Implementation Summary
## Bible Word Study Foundation - UI and Workspace Integration

### Overview
Implemented complete UI foundation for Bible Word Study feature, enabling users to select scripture text, open a dedicated analysis workspace, and view original-language annotations. Phase 1 focuses on UI/UX and workspace architecture; Phase 2 will add backend data retrieval.

---

## Architecture Changes

### 1. Data Model Enhancements (`src/app/core/models/bible.models.ts`)

**Added Interfaces:**

```typescript
interface WordSelection {
  text: string;              // Selected word(s)
  startOffset: number;       // Offset in verse text
  endOffset: number;         // Offset in verse text
  verseId: string;          // DOM reference ID
  book: string;             // Book name
  chapter: number;          // Chapter number
  verse: number;            // Verse number
}

interface LemmaData {
  strongsId: string;        // Strong's reference (e.g., "G3056", "H1")
  language: 'greek' | 'hebrew';
  lemma: string;            // Original-language word
  transliteration: string;  // Latin representation
  definition: string;       // Brief definition
}

interface WordStudyData {
  selection: WordSelection;
  lemmas: LemmaData[];
  sourceModuleId: string;
  sourceModuleName: string;
}
```

**Purpose:** Provide type-safe structures for word selection, lemma data, and workspace state.

---

## State Management Extensions (`src/app/core/state/app.state.ts`)

### New Interfaces

```typescript
interface WordStudyPanel {
  id: string;
  sourceModuleId: string;
  sourceModuleName: string;
  selection: WordSelection;
  lemmas: LemmaData[];
  loading: boolean;
  error: string | null;
}

type WorkspaceTab = OpenPanel | WordStudyPanel;

function isPanelReader(tab: WorkspaceTab): tab is OpenPanel;
function isPanelWordStudy(tab: WorkspaceTab): tab is WordStudyPanel;
```

### New Signals in AppState

```typescript
readonly wordStudyPanels = signal<WordStudyPanel[]>([]);
readonly activeWordStudyPanel = computed(() =>
  this.wordStudyPanels().find(p => p.id === this.activePanelId()) ?? null
);
readonly allOpenPanels = computed(() => [
  ...this.openPanels(),
  ...this.wordStudyPanels(),
]);
```

### New Methods in AppState

```typescript
// Open a word study panel with a selection
openWordStudy(selection: WordSelection, sourceModuleId: string, sourceModuleName: string): void

// Close a word study panel
closeWordStudyPanel(id: string): void

// Update word study panel (for loading lemmas)
updateWordStudyPanel(id: string, partial: Partial<WordStudyPanel>): void
```

### Updated Methods

```typescript
// Modified to handle both panel types
closePanel(id: string): void
```

**Rationale:** Separates concerns between reader panels and word study panels while maintaining unified workspace navigation.

---

## UI Components

### 1. Reader Panel Context Menu

**File:** `src/app/features/reader/reader-panel.component.ts`

**Features:**
- Right-click detection on scripture text
- Text selection capture with offset calculation
- Verse ID extraction from DOM attributes
- Context menu positioning at mouse coordinates
- Four menu options (Highlight, Notes, Word Analysis, Lexicon)
- "Word Analysis" triggers word study panel creation

**Key Methods:**

```typescript
protected onContextMenu(event: MouseEvent): void
// Prevents default, captures selection, finds verse context

protected closeContextMenu(): void
// Closes menu when action taken or background clicked

protected onContextMenuAction(action: string): void
// Handles "word-analysis" action by calling state.openWordStudy()

private getTextOffset(node: Node, offset: number, container: HTMLElement): number
// Calculates character offset within verse span for multi-word selections
```

**HTML Template:**
- Added `(contextmenu)="onContextMenu($event)"` to scroll container
- Added `#scriptureEl` ViewChild reference for DOM access
- Added context menu overlay with button list
- Menu positioned absolutely with `top.px` and `left.px` bindings

**Styling:**
```scss
.context-menu {
  position: fixed;
  background: var(--panel-bg-color);
  border: 1px solid var(--tab-border-color);
  border-radius: 4px;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
  z-index: 1000;
  min-width: 150px;
  overflow: hidden;
}

.context-menu-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  cursor: pointer;
  transition: background 0.1s;
  
  &:hover {
    background: var(--panel-hover-bg);
  }
}
```

### 2. Word Study Panel Component

**File:** `src/app/features/word-study/word-study.component.ts`

**Features:**
- Accepts `WordStudyPanel` input signal
- Auto-loads lemma data via effect/untracked pattern
- Lazy-loads from `BibleService.getWordLemmas()`
- Manages loading, error, and display states
- Collapsible sections with toggle handlers
- Proper Angular cleanup with DestroyRef

**Component Structure:**

```typescript
export class WordStudyComponent {
  readonly panel = input.required<WordStudyPanel>();

  protected readonly state = inject(AppState);
  private readonly bibleService = inject(BibleService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly lemmaExpanded = signal(false);
  protected readonly translationExpanded = signal(false);
  protected readonly rootExpanded = signal(false);
  protected readonly sensesExpanded = signal(false);

  constructor() {
    effect(() => {
      const p = this.panel();
      untracked(() => {
        this.loadWordLemmas(p);
      });
    });
  }

  private loadWordLemmas(panel: WordStudyPanel): void
  // Calls BibleService.getWordLemmas(), updates panel state
  
  protected toggleSection(section: 'lemma' | 'translation' | 'root' | 'senses'): void
  // Toggles collapsible section expanded state
}
```

**Template Structure:**
- Toolbar with module name, selected word, verse reference
- Four collapsible sections:
  1. **Lemma** - Shows Strong's ID, language badge, lemma, transliteration, definition
  2. **Translation** - Placeholder for future translation distribution chart
  3. **Root** - Placeholder for future root analysis
  4. **Senses** - Placeholder for future sense definitions
- Loading state with spinner message
- Error state with alert role
- Empty state when no lemmas available

**Styling Features:**
- Responsive flex layout
- Language badges (Greek blue, Hebrew red)
- Monospace fonts for Strong's IDs
- Hover states on section headers
- Scrollable content area
- Theme variable integration

### 3. Reader Area Component (Workspace)

**File:** `src/app/features/reader/reader-area.component.ts`

**Changes:**
- Imported `WordStudyComponent`
- Added to component imports array

**HTML Template Updates:**
```html
<div class="tab-bar">
  @for (panel of state.allOpenPanels(); track panel.id) {
    <button class="tab" [class.active]="state.activePanelId() === panel.id" [class.word-study]="'sourceModuleId' in panel">
      @if ('sourceModuleId' in panel) {
        📖 Word Study: {{ panel.selection.text }}
      } @else {
        {{ panel.moduleName }}
      }
      <!-- close button -->
    </button>
  }
</div>

<as-split>
  <as-split-area>
    @if (state.activePanel(); as panel) {
      <app-reader-panel [panel]="panel" />
    } @else if (state.activeWordStudyPanel(); as panel) {
      <app-word-study [panel]="panel" />
    }
  </as-split-area>
</as-split>
```

**Tab Styling:**
```scss
.tab.word-study {
  font-style: italic;
  color: var(--link-color);
}
```

---

## Service Layer Extensions

### BibleService (`src/app/core/services/bible.service.ts`)

**New Methods:**

```typescript
/**
 * Retrieve lemma annotations for a word at a specific location.
 * Returns Strong's identifiers and original-language data.
 * Phase 1: Returns empty array
 * Phase 2: Will parse SWORD annotations
 */
getWordLemmas(
  moduleId: string,
  book: string,
  chapter: number,
  verse: number,
  wordText: string
): Promise<LemmaData[]>

/**
 * Retrieve lexical definition from installed dictionaries.
 * Supports Strong's Greek and Hebrew identifiers.
 * Phase 1: Returns null
 * Phase 2: Will query installed lexicon modules
 */
getLexicalDefinition(strongsId: string): Promise<string | null>
```

**Error Handling:**
- Both methods catch errors and return empty/null gracefully
- Prevents blocking UI if backend not ready

---

## Backend Integration

### Tauri Commands (`src-tauri/src/commands/bible.rs`)

**New Command Signatures:**

```rust
#[tauri::command]
pub fn get_word_lemmas(
    state: State<'_, AppState>,
    module_id: String,
    book: String,
    chapter: u32,
    verse: u32,
    word_text: String,
) -> Result<Vec<LemmaData>, String>

#[tauri::command]
pub fn get_lexical_definition(
    state: State<'_, AppState>,
    strongs_id: String,
) -> Result<Option<String>, String>
```

**Current Implementation (Phase 1):**
- Both return empty/None results
- Detailed comments specify Phase 2 requirements:
  1. Extract SWORD annotations (strongs attributes)
  2. Parse Strong's identifiers
  3. Query installed lexicon modules
  4. Return structured results or None if unavailable

**Registration:**
```rust
// In src-tauri/src/lib.rs
.invoke_handler(tauri::generate_handler![
  commands::bible::get_word_lemmas,
  commands::bible::get_lexical_definition,
  // ... other commands
])
```

---

## Testing

### Regression Test Suite (`src/app/core/state/app.state.spec.ts`)

**New Test Cases (6 total):**

1. **Opens a word study panel with selection**
   - Verifies panel creation with correct module and selection data
   - Confirms active panel ID assignment

2. **Allows multiple word study panels independently**
   - Creates two word study panels with different selections
   - Confirms unique IDs and state isolation

3. **Closes word study panel correctly**
   - Verifies panel removal and active panel update

4. **Updates word study panel correctly**
   - Confirms lemma data loading and state changes
   - Tests loading flag and error handling

5. **Preserves reader panels and word study panels together in allOpenPanels**
   - Confirms both types appear in `allOpenPanels` computed
   - Verifies count and type separation

6. **Closes all panels when closePanel is called on any panel type**
   - Tests generic closePanel with both reader and word study panels
   - Confirms proper active panel switching

**Test Results:**
- **Before:** 243 tests
- **After:** 249 tests (243 existing + 6 new)
- **Status:** All passing ✓

### Build & Integration Tests

**Angular Build:**
```
✔ Building completed
Bundle size: 535.65 kB (warning: exceeds 500 kB budget by 35.65 kB)
Result: SUCCESS
```

**Angular Unit Tests:**
```
Test Files: 12 passed
Tests: 249 passed
Duration: 2.09s
Result: PASS ✓
```

**Cargo Tests:**
```
Total crates: 11
Tests: 92 passed, 4 ignored (require VERA_SWORD_* environment)
Result: PASS ✓
```

---

## User Workflow

### 1. Word Selection
1. User reads scripture in any open Bible module
2. Selects one or more words by clicking and dragging
3. Right-clicks to open context menu

### 2. Word Analysis Option
4. Context menu shows four options:
   - 🔆 Highlight (placeholder)
   - 📝 Notes (placeholder)
   - 📖 **Word Analysis** (functional)
   - 📚 Lexicon (placeholder)
5. Clicks "Word Analysis"

### 3. Word Study Panel Opens
6. New tab appears: "📖 Word Study: [selected word]"
7. Toolbar displays:
   - Source module name (e.g., "King James Version")
   - Selected word (prominent)
   - Verse reference (e.g., "John 1:1")
8. Lemma section begins loading

### 4. Lemma Display (Phase 2 Data)
9. When data available, Lemma section shows:
   - Strong's ID with language badge
   - Original-language word (Greek/Hebrew)
   - Transliteration
   - Definition
10. User can toggle other sections as placeholders

### 5. Tab Navigation
11. User can:
    - Switch between reader tabs
    - Switch to word study tab
    - Close word study tab (returns to reader)
    - Original reader state fully preserved

---

## Code Changes Summary

### New Files
- None (all existing components extended)

### Modified Files (12 total)

**Models:**
1. `src/app/core/models/bible.models.ts` - WordSelection, LemmaData interfaces

**State Management:**
2. `src/app/core/state/app.state.ts` - WordStudyPanel, panel methods, type guards

**Services:**
3. `src/app/core/services/bible.service.ts` - getWordLemmas(), getLexicalDefinition()

**Components:**
4. `src/app/features/reader/reader-panel.component.ts` - Context menu logic
5. `src/app/features/reader/reader-panel.component.html` - Context menu UI
6. `src/app/features/reader/reader-panel.component.scss` - Context menu styles
7. `src/app/features/reader/reader-area.component.ts` - WordStudyComponent import
8. `src/app/features/reader/reader-area.component.html` - Tab rendering
9. `src/app/features/reader/reader-area.component.scss` - Tab styling
10. `src/app/features/word-study/word-study.component.ts` - Full implementation
11. `src/app/features/word-study/word-study.component.html` - Template
12. `src/app/features/word-study/word-study.component.scss` - Styles

**Tests:**
13. `src/app/core/state/app.state.spec.ts` - 6 new regression tests

**Backend:**
14. `src-tauri/src/commands/bible.rs` - New commands
15. `src-tauri/src/lib.rs` - Command registration

---

## Preserved Existing Functionality

✓ Continuous bidirectional scripture scrolling
✓ Inline chapter typography and formatting
✓ In-place Bible translation switching (preserves reference)
✓ Exact verse preservation and navigation
✓ Independent reading positions per panel
✓ Module installation and removal
✓ Search functionality
✓ Light and dark theme support
✓ Tab-based workspace navigation
✓ History management (back/forward buttons)
✓ All existing reader panel interactions

---

## Phase 1 Completion Criteria

✓ Scripture text selection working
✓ Right-click context menu implemented
✓ Word Analysis option functional
✓ Word Study workspace tab created
✓ Toolbar displays selection context
✓ Collapsible sections implemented (Lemma, Translation, Root, Senses)
✓ Lemma and Translation initially collapsed
✓ Original scripture tab preserved with full state
✓ Regression tests passing
✓ No existing functionality regressed

---

## Phase 2 Prerequisites

For Phase 2 (Objective 3B: Original-Language Data Foundation), the following are needed:

1. **SWORD Module Annotation Extraction**
   - Parse strongs attributes from OSIS markup
   - Extract Strong's IDs from selected words
   - Support multi-word selections (array of lemmas)

2. **Dictionary Service**
   - Query installed lexicon modules
   - Support StrongsGreekDictionary
   - Support StrongsHebrewDictionary
   - Fallback gracefully when dictionaries not installed

3. **Backend Command Implementation**
   - Implement `get_word_lemmas` with actual extraction
   - Implement `get_lexical_definition` with dictionary lookup
   - Add tests with real SWORD modules

4. **Frontend Data Integration**
   - Connect word study component to real backend data
   - Handle missing annotations gracefully
   - Distinguish partial from complete functionality

---

## Remaining Limitations

1. **Lemma Data** - Currently returns empty (Phase 2 feature)
2. **Dictionary Lookup** - Currently returns null (Phase 2 feature)
3. **Translation Chart** - Not implemented (Phase 2 feature)
4. **Root Analysis** - Not implemented (Phase 2+ feature)
5. **Sense Definitions** - Not implemented (Phase 2+ feature)
6. **Pronunciation** - Not implemented (future feature)
7. **Multi-word Lemma Associations** - Single word focus (Phase 2 to refine)

---

## Deployment Notes

- No breaking changes to existing API or state shape
- All new signals and methods are additive
- Backward compatible with existing reader panel code
- No new dependencies added
- No database schema changes
- Phase 1 can coexist with existing functionality during Phase 2 development

---

**Implementation Date:** 2026-11-30
**Status:** Complete and tested ✓
**Next Phase:** 3B - Original-Language Data Foundation
