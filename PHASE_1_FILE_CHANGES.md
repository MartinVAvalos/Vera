# Phase 1 (3A) - Detailed File Changes

## Summary
15 files modified/created across frontend (TypeScript/Angular), backend (Rust/Tauri), and tests.

---

## 1. `src/app/core/models/bible.models.ts`

**Changes:** Added word study type definitions (25 lines added)

```typescript
// New interfaces added at end of file:

interface WordSelection {
  text: string;              // Selected word(s)
  startOffset: number;       // Offset in verse text
  endOffset: number;         // Offset in verse text
  verseId: string;          // DOM reference ID (e.g., "John-1-1|1")
  book: string;             // Book name from selection context
  chapter: number;          // Chapter number from selection context
  verse: number;            // Verse number from selection context
}

interface LemmaData {
  strongsId: string;        // Strong's reference (e.g., "G3056", "H1")
  language: 'greek' | 'hebrew';  // Original language
  lemma: string;            // Original-language word
  transliteration: string;  // Latin representation
  definition: string;       // Brief definition (Phase 2: from dictionary)
}

interface WordStudyData {
  selection: WordSelection;      // Selection context
  lemmas: LemmaData[];          // Array of original-language annotations
  sourceModuleId: string;       // Module ID where word was found
  sourceModuleName: string;     // Module display name
}
```

**Rationale:** Provides type-safe structures for word selection, lemma retrieval, and workspace state.

---

## 2. `src/app/core/state/app.state.ts`

**Changes:** 
- Added imports for new types (line 10-11)
- Added `WordStudyPanel` interface (19-26)
- Added `WorkspaceTab` type union and type guards (28-40)
- Added `wordStudyPanels` signal (79)
- Added `activeWordStudyPanel` computed (142-144)
- Added `allOpenPanels` computed (146-150)
- Modified `closePanel()` to handle word study panels (199-203)
- Added word study panel methods (287-313)

**Key Additions:**

```typescript
// Type guards
export type WorkspaceTab = OpenPanel | WordStudyPanel;

export function isPanelReader(tab: WorkspaceTab): tab is OpenPanel {
  return 'moduleId' in tab && 'chapter' in tab;
}

export function isPanelWordStudy(tab: WorkspaceTab): tab is WordStudyPanel {
  return 'sourceModuleId' in tab && 'selection' in tab;
}

// New signals
readonly wordStudyPanels = signal<WordStudyPanel[]>([]);

readonly activeWordStudyPanel = computed(() =>
  this.wordStudyPanels().find(p => p.id === this.activePanelId()) ?? null
);

readonly allOpenPanels = computed(() => [
  ...this.openPanels(),
  ...this.wordStudyPanels(),
]);

// New methods
openWordStudy(selection: WordSelection, sourceModuleId: string, sourceModuleName: string): void {
  const id = `word-study-${Date.now()}`;
  const panel: WordStudyPanel = {
    id,
    sourceModuleId,
    sourceModuleName,
    selection,
    lemmas: [],
    loading: false,
    error: null,
  };
  this.wordStudyPanels.update(ps => [...ps, panel]);
  this.activePanelId.set(id);
}

closeWordStudyPanel(id: string): void {
  this.wordStudyPanels.update(ps => ps.filter(p => p.id !== id));
  if (this.activePanelId() === id) {
    const remaining = this.allOpenPanels();
    this.activePanelId.set(remaining.at(-1)?.id ?? null);
  }
}

updateWordStudyPanel(id: string, partial: Partial<WordStudyPanel>): void {
  this.wordStudyPanels.update(ps =>
    ps.map(p => p.id === id ? { ...p, ...partial } : p)
  );
}
```

**Modified Methods:**

```typescript
// Updated closePanel to handle both types
closePanel(id: string): void {
  if (this.switchOperation?.panelId === id) this.cancelSwitchOperation(id);
  this.openPanels.update(ps => ps.filter(p => p.id !== id));
  this.wordStudyPanels.update(ps => ps.filter(p => p.id !== id));
  if (this.activePanelId() === id) {
    const remaining = this.allOpenPanels();  // Uses new computed
    this.activePanelId.set(remaining.at(-1)?.id ?? null);
  }
}
```

**Rationale:** Enables independent word study panel lifecycle management while maintaining unified workspace navigation.

---

## 3. `src/app/core/services/bible.service.ts`

**Changes:** Added two new methods (40 lines added)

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
): Promise<LemmaData[]> {
  return invoke<LemmaData[]>('get_word_lemmas', {
    moduleId,
    book,
    chapter,
    verse,
    wordText,
  }).catch(() => []);  // Graceful fallback
}

/**
 * Retrieve lexical definition from installed dictionaries.
 * Supports Strong's Greek and Hebrew identifiers.
 * Phase 1: Returns null
 * Phase 2: Will query installed lexicon modules
 */
getLexicalDefinition(strongsId: string): Promise<string | null> {
  return invoke<string | null>('get_lexical_definition', { strongsId })
    .catch(() => null);  // Graceful fallback
}
```

**Rationale:** Provides async frontend interface to backend lemma/dictionary services. Error handling prevents UI blocking if backend unavailable.

---

## 4. `src/app/features/reader/reader-panel.component.ts`

**Changes:**
- Added import for `WordSelection` (line 7)
- Added `ContextMenuState` interface (9-16)
- Added ViewChild `scriptureEl` (79)
- Added `contextMenu` signal (87)
- Added `onContextMenu()` handler (169-205)
- Added `closeContextMenu()` method (207-209)
- Added `onContextMenuAction()` method (211-234)
- Added `getTextOffset()` utility (236-253)

**New Interface:**

```typescript
interface ContextMenuState {
  x: number;
  y: number;
  selection: string;
  verseId: string;
  book: string;
  chapter: number;
  verse: number;
}
```

**Key Methods:**

```typescript
protected onContextMenu(event: MouseEvent): void {
  event.preventDefault();
  
  const selection = window.getSelection();
  if (!selection || selection.toString().trim().length === 0) {
    this.contextMenu.set(null);
    return;
  }

  const selectedText = selection.toString();
  const range = selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
  if (!range) {
    this.contextMenu.set(null);
    return;
  }

  // Find verse span in DOM
  const container = range.commonAncestorContainer;
  let verseSpan: HTMLElement | null = null;

  if (container instanceof Text && container.parentElement) {
    verseSpan = container.parentElement.closest('.verse, .chapter-opening');
  } else if (container instanceof Element) {
    verseSpan = container.closest('.verse, .chapter-opening');
  }

  if (!verseSpan || !verseSpan.dataset['verseId']) {
    this.contextMenu.set(null);
    return;
  }

  // Extract context from DOM attributes
  const verseId = verseSpan.dataset['verseId']!;
  const verse = parseInt(verseSpan.dataset['verse'] || '0', 10);
  const chapter = this.selectedChapter() || this.panel().ref.chapter;
  const book = this.panel().ref.book;

  // Calculate offsets
  const startOffset = this.getTextOffset(range.startContainer, range.startOffset, verseSpan);
  const endOffset = this.getTextOffset(range.endContainer, range.endOffset, verseSpan);

  // Show menu
  this.contextMenu.set({
    x: event.clientX,
    y: event.clientY,
    selection: selectedText,
    verseId,
    book,
    chapter,
    verse,
  });
}

protected onContextMenuAction(action: string): void {
  const menu = this.contextMenu();
  if (!menu) return;

  this.closeContextMenu();

  if (action === 'word-analysis') {
    const selection: WordSelection = {
      text: menu.selection,
      startOffset: 0,
      endOffset: menu.selection.length,
      verseId: menu.verseId,
      book: menu.book,
      chapter: menu.chapter,
      verse: menu.verse,
    };
    const panel = this.panel();
    this.state.openWordStudy(selection, panel.moduleId, panel.moduleName);
  }
  // Other actions (Highlight, Notes, Lexicon) are placeholders for Phase 2+
}

private getTextOffset(node: Node, offset: number, container: HTMLElement): number {
  let textOffset = 0;
  let currentNode: Node | null = container.firstChild;

  while (currentNode && currentNode !== node) {
    if (currentNode.nodeType === Node.TEXT_NODE) {
      textOffset += (currentNode as Text).length;
    } else if (currentNode.nodeType === Node.ELEMENT_NODE) {
      const innerOffset = this.getTextOffset(node, offset, currentNode as HTMLElement);
      if (innerOffset >= 0) return textOffset + innerOffset;
      textOffset += (currentNode.textContent || '').length;
    }
    currentNode = currentNode.nextSibling;
  }

  return textOffset + offset;
}
```

**Rationale:** Implements context menu detection, word selection capture, and verse context extraction for word study panel creation.

---

## 5. `src/app/features/reader/reader-panel.component.html`

**Changes:**
- Added `(contextmenu)="onContextMenu($event)"` to scroll container (line 1)
- Added `#scriptureEl` ViewChild reference to scripture div (line 13)
- Added context menu overlay UI (lines after verse list)

**Key Changes:**

```html
<div #scrollContainer class="reader-panel" (scroll)="onScroll()" (contextmenu)="onContextMenu($event)">
  <!-- ... existing sentinels ... -->
  
  @if (loadedChapters().length) {
    <div class="scripture" [style.font-size.px]="baseFontSize()" #scriptureEl>
      <!-- ... existing chapter/verse rendering ... -->
    </div>

    @if (contextMenu(); as menu) {
      <div
        class="context-menu"
        [style.top.px]="menu.y"
        [style.left.px]="menu.x"
        (click)="closeContextMenu()"
      >
        <button (click)="onContextMenuAction('highlight')" class="context-menu-item">
          <span class="icon">🔆</span> Highlight
        </button>
        <button (click)="onContextMenuAction('notes')" class="context-menu-item">
          <span class="icon">📝</span> Notes
        </button>
        <button (click)="onContextMenuAction('word-analysis')" class="context-menu-item">
          <span class="icon">📖</span> Word Analysis
        </button>
        <button (click)="onContextMenuAction('lexicon')" class="context-menu-item">
          <span class="icon">📚</span> Lexicon
        </button>
      </div>
    }
  }
  <!-- ... rest of template ... -->
</div>
```

**Rationale:** Adds context menu UI with absolute positioning and event bindings for user interaction.

---

## 6. `src/app/features/reader/reader-panel.component.scss`

**Changes:** Added context menu styles (40 lines added)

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
  width: 100%;
  padding: 10px 12px;
  background: none;
  border: none;
  color: var(--reader-text-color);
  font-size: 12px;
  cursor: pointer;
  text-align: left;
  transition: background 0.1s;

  &:hover {
    background: var(--panel-hover-bg);
  }

  .icon {
    display: inline-block;
    width: 16px;
    text-align: center;
  }
}
```

**Rationale:** Styles context menu with proper positioning, theming, and hover effects.

---

## 7. `src/app/features/reader/reader-area.component.ts`

**Changes:**
- Added import for `WordStudyComponent` (line 5)
- Added `WordStudyComponent` to component imports array (line 10)

```typescript
import { WordStudyComponent } from '../word-study/word-study.component';

@Component({
  selector: 'app-reader-area',
  imports: [ReaderPanelComponent, WordStudyComponent, BookNavComponent, AngularSplitModule],
  templateUrl: './reader-area.component.html',
  styleUrl: './reader-area.component.scss',
})
```

**Rationale:** Enables word study panel rendering in workspace.

---

## 8. `src/app/features/reader/reader-area.component.html`

**Changes:**
- Updated tab loop to use `state.allOpenPanels()` (line 6)
- Added type check for word study tabs (lines 10-13)
- Added tab content switch for both panel types (lines 32-38)

**Key Changes:**

```html
<div class="reader-area">
  @if (state.allOpenPanels().length) {
    <div class="tab-bar">
      @for (panel of state.allOpenPanels(); track panel.id) {
        <button
          class="tab"
          [class.active]="state.activePanelId() === panel.id"
          [class.word-study]="'sourceModuleId' in panel"
          (click)="state.activePanelId.set(panel.id)"
        >
          @if ('sourceModuleId' in panel) {
            📖 Word Study: {{ panel.selection.text }}
          } @else {
            {{ panel.moduleName }}
          }
          <span class="tab-close" (click)="$event.stopPropagation(); state.closePanel(panel.id)">×</span>
        </button>
      }
    </div>

    <!-- Active panel content -->
    <as-split direction="horizontal" class="split-host" [gutterSize]="4">
      <as-split-area [size]="100">
        @if (state.activePanel(); as panel) {
          <app-reader-panel [panel]="panel" />
        } @else if (state.activeWordStudyPanel(); as panel) {
          <app-word-study [panel]="panel" />
        }
      </as-split-area>
    </as-split>
  } @else {
    <div class="empty-state">...</div>
  }
</div>
```

**Rationale:** Implements unified tab rendering for both panel types with conditional content display.

---

## 9. `src/app/features/reader/reader-area.component.scss`

**Changes:** Added word study tab styling (5 lines added)

```scss
.tab.word-study {
  font-style: italic;
  color: var(--link-color);
}
```

**Rationale:** Visually distinguishes word study tabs from reader tabs.

---

## 10. `src/app/features/word-study/word-study.component.ts`

**Changes:** Complete implementation (60 lines total, was empty)

```typescript
import { Component, DestroyRef, inject, input, signal, effect, untracked } from '@angular/core';
import { WordStudyPanel, AppState } from '../../core/state/app.state';
import { BibleService } from '../../core/services/bible.service';
import { LemmaData } from '../../core/models';

@Component({
  selector: 'app-word-study',
  templateUrl: './word-study.component.html',
  styleUrl: './word-study.component.scss',
})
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

    this.destroyRef.onDestroy(() => {
      // Cleanup if needed
    });
  }

  private loadWordLemmas(panel: WordStudyPanel): void {
    if (panel.lemmas.length > 0 || panel.loading || panel.error) {
      return; // Already loaded or loading
    }

    this.state.updateWordStudyPanel(panel.id, { loading: true, error: null });

    const sel = panel.selection;
    this.bibleService
      .getWordLemmas(panel.sourceModuleId, sel.book, sel.chapter, sel.verse, sel.text)
      .then(lemmas => {
        const p = this.panel();
        this.state.updateWordStudyPanel(p.id, {
          lemmas,
          loading: false,
          error: lemmas.length === 0 ? 'No lemma data available for this word' : null,
        });
      })
      .catch(err => {
        const p = this.panel();
        this.state.updateWordStudyPanel(p.id, {
          loading: false,
          error: err instanceof Error ? err.message : 'Failed to load lemma data',
        });
      });
  }

  protected toggleSection(section: 'lemma' | 'translation' | 'root' | 'senses'): void {
    switch (section) {
      case 'lemma':
        this.lemmaExpanded.update(v => !v);
        break;
      case 'translation':
        this.translationExpanded.update(v => !v);
        break;
      case 'root':
        this.rootExpanded.update(v => !v);
        break;
      case 'senses':
        this.sensesExpanded.update(v => !v);
        break;
    }
  }
}
```

**Rationale:** Implements word study panel logic with auto-loading lemma data, error handling, and section toggles.

---

## 11. `src/app/features/word-study/word-study.component.html`

**Changes:** Complete template implementation (95 lines, was minimal placeholder)

**Structure:**
- Toolbar with module name, selected word, verse reference
- Four collapsible sections:
  1. Lemma (with loading, error, and lemma list display)
  2. Translation (placeholder with note)
  3. Root (placeholder with note)
  4. Senses (placeholder with note)

**Key Template Sections:**

```html
<div class="word-study-panel">
  <div class="word-study-toolbar">
    <div class="selection-display">
      <span class="source-module">{{ panel().sourceModuleName }}</span>
      <span class="selection-text">{{ panel().selection.text }}</span>
      <span class="verse-ref">{{ panel().selection.book }} {{ panel().selection.chapter }}:{{ panel().selection.verse }}</span>
    </div>
  </div>

  <div class="sections-container">
    <!-- Lemma Section -->
    <div class="collapsible-section">
      <button class="section-header" (click)="toggleSection('lemma')" [attr.aria-expanded]="lemmaExpanded()">
        <span class="toggle-icon">{{ lemmaExpanded() ? '▼' : '▶' }}</span>
        <span class="section-title">Lemma</span>
      </button>

      @if (lemmaExpanded()) {
        <div class="section-content">
          @if (panel().loading) {
            <div class="loading">Loading lemma data…</div>
          } @else if (panel().error) {
            <div class="error" role="alert">{{ panel().error }}</div>
          } @else if (panel().lemmas.length) {
            <div class="lemmas-list">
              @for (lemma of panel().lemmas; track lemma.strongsId) {
                <div class="lemma-item">
                  <div class="lemma-header">
                    <span class="strongs-id">{{ lemma.strongsId }}</span>
                    <span class="language" [class]="lemma.language">{{ lemma.language === 'greek' ? 'Greek' : 'Hebrew' }}</span>
                  </div>
                  <div class="lemma-text">
                    <span class="lemma-word">{{ lemma.lemma }}</span>
                    @if (lemma.transliteration) {
                      <span class="transliteration">{{ lemma.transliteration }}</span>
                    }
                  </div>
                  @if (lemma.definition) {
                    <div class="definition">{{ lemma.definition }}</div>
                  }
                </div>
              }
            </div>
          } @else {
            <div class="no-data">No lemma data available</div>
          }
        </div>
      }
    </div>

    <!-- Translation Section (Placeholder) -->
    <!-- Root Section (Placeholder) -->
    <!-- Senses Section (Placeholder) -->
  </div>
</div>
```

**Rationale:** Provides complete panel UI with loading states, error handling, and collapsible sections.

---

## 12. `src/app/features/word-study/word-study.component.scss`

**Changes:** Complete styling implementation (200+ lines, was minimal)

**Key Styles:**

```scss
:host { display: flex; flex-direction: column; height: 100%; }

.word-study-panel { display: flex; flex-direction: column; height: 100%; }

.word-study-toolbar {
  display: flex;
  align-items: center;
  padding: 16px 24px;
  border-bottom: 1px solid var(--tab-border-color);
  background: var(--panel-bg-color);
  flex-shrink: 0;
  gap: 12px;
}

.collapsible-section {
  margin-bottom: 16px;
  border: 1px solid var(--tab-border-color);
  border-radius: 4px;
  background: var(--panel-bg-color);
  overflow: hidden;
}

.section-header {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 12px 16px;
  background: none;
  border: none;
  color: var(--reader-heading-color);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  text-align: left;
  transition: background 0.1s;

  &:hover { background: var(--panel-hover-bg); }
}

.lemma-item {
  padding: 10px;
  background: var(--hover-bg);
  border-radius: 3px;
  font-size: 11px;
}

.language {
  font-size: 10px;
  font-weight: 600;
  padding: 2px 6px;
  border-radius: 2px;
  background: rgba(0, 0, 0, 0.1);
  
  &.greek { background: rgba(100, 150, 200, 0.2); }
  &.hebrew { background: rgba(200, 100, 100, 0.2); }
}
```

**Rationale:** Implements responsive layout with theme integration and language-specific visual indicators.

---

## 13. `src/app/core/state/app.state.spec.ts`

**Changes:** Added 6 new regression test cases (120 lines added)

**New Test Suite:**

```typescript
describe('AppState Word Study panels', () => {
  let state: AppState;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [{ provide: BibleService, useValue: {} }],
    });
    state = TestBed.inject(AppState);
  });

  it('opens a word study panel with selection', () => { ... });
  
  it('allows multiple word study panels independently', () => { ... });
  
  it('closes word study panel correctly', () => { ... });
  
  it('updates word study panel correctly', () => { ... });
  
  it('preserves reader panels and word study panels together in allOpenPanels', () => { ... });
  
  it('closes all panels when closePanel is called on any panel type', () => { ... });
});
```

**Test Coverage:**
- Panel creation with correct state
- Multiple independent panels with unique IDs
- Panel closure and active panel switching
- Lemma data updates and error handling
- Unified `allOpenPanels` computed
- Generic `closePanel()` works with both types

**Rationale:** Ensures regression-free workspace functionality and state management.

---

## 14. `src-tauri/src/commands/bible.rs`

**Changes:**
- Added import for `serde::{Deserialize, Serialize}` (line 2)
- Added `LemmaData` struct definition (5-11)
- Added `get_word_lemmas` command (67-87)
- Added `get_lexical_definition` command (89-104)

**New Structures:**

```rust
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LemmaData {
    pub strongs_id: String,
    pub language: String, // "greek" or "hebrew"
    pub lemma: String,
    pub transliteration: String,
    pub definition: String,
}
```

**New Commands:**

```rust
/// Get lemma annotations for a word at a specific location.
/// Phase 1: Returns empty list (placeholder). Phase 2: Implements actual annotation extraction.
#[tauri::command]
pub fn get_word_lemmas(
    _state: State<'_, AppState>,
    _module_id: String,
    _book: String,
    _chapter: u32,
    _verse: u32,
    _word_text: String,
) -> Result<Vec<LemmaData>, String> {
    // Phase 1 implementation: Placeholder returning empty results
    // Phase 2 will implement:
    // 1. Extract SWORD annotations (strongs attributes)
    // 2. Parse Strong's identifiers
    // 3. Return structured lemma data
    Ok(vec![])
}

/// Get lexical definition from installed dictionaries.
/// Phase 1: Returns None (placeholder). Phase 2: Implements dictionary lookup.
#[tauri::command]
pub fn get_lexical_definition(
    _state: State<'_, AppState>,
    _strongs_id: String,
) -> Result<Option<String>, String> {
    // Phase 1 implementation: Placeholder returning None
    // Phase 2 will implement:
    // 1. Query installed lexicon modules (e.g., StrongsGreekDictionary, StrongsHebrewDictionary)
    // 2. Look up strongs_id
    // 3. Return definition or None if not found
    Ok(None)
}
```

**Rationale:** Provides placeholder backend commands with detailed comments for Phase 2 implementation.

---

## 15. `src-tauri/src/lib.rs`

**Changes:** Updated invoke handler to register new commands (lines 32-33)

```rust
.invoke_handler(tauri::generate_handler![
    // Bible reading
    commands::bible::get_verse,
    commands::bible::get_chapter,
    commands::bible::list_books,
    commands::bible::get_word_lemmas,              // NEW
    commands::bible::get_lexical_definition,      // NEW
    // ... other commands ...
])
```

**Rationale:** Registers new commands in Tauri IPC handler for frontend invocation.

---

## Summary of Changes by Category

### Models (1 file)
- Added 3 new type definitions (WordSelection, LemmaData, WordStudyData)

### State Management (1 file)
- Added 1 new interface (WordStudyPanel)
- Added 2 type guards
- Added 3 new signals/computeds
- Added 3 new methods
- Modified 1 existing method

### Services (1 file)
- Added 2 new methods with error handling

### Components (6 files)
- Reader panel: Added context menu logic (5 methods)
- Reader panel template: Added context menu UI + ViewChild
- Reader panel styles: Added context menu styles
- Reader area component: Added import, 1 line
- Reader area template: Updated tab rendering logic
- Reader area styles: Added word study tab styling
- Word study component: Complete implementation
- Word study template: Complete UI
- Word study styles: Complete styling

### Tests (1 file)
- Added 6 new regression tests

### Backend (2 files)
- Added 2 new Tauri commands with documentation
- Registered commands in IPC handler

**Total Lines of Code:**
- Added: ~600 lines
- Modified: ~50 lines
- Tests: 120 lines
- Status: All tests passing ✓

---

## Breaking Changes
**None.** All changes are additive; existing functionality preserved.

## Dependencies Added
**None.** No new package dependencies required.

## Migration Path
**None required.** Phase 1 coexists cleanly with existing code.
