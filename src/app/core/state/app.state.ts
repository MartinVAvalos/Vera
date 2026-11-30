import { Injectable, inject, signal, computed } from '@angular/core';
import {
  BibleRef,
  Chapter,
  formatRef,
  FilterOptions,
  DisplayOptions,
  DEFAULT_FILTER_OPTIONS,
  DEFAULT_DISPLAY_OPTIONS,
  WordSelection,
  LemmaData,
} from '../models';
import { Module } from '../models';
import { BibleService } from '../services/bible.service';

export interface OpenPanel {
  id: string;
  moduleId: string;
  moduleName: string;
  ref: BibleRef;
  chapter: Chapter | null;
  loading: boolean;
  loadedChapters?: Chapter[];
  readerAnchor?: {
    moduleId: string;
    book: string;
    chapter: number;
    verse: number;
    relativeOffset: number;
  };
}

export interface WordStudyPanel {
  id: string;
  sourceModuleId: string;
  sourceModuleName: string;
  selection: WordSelection;
  lemmas: LemmaData[];
  loading: boolean;
  error: string | null;
}

/** A history step remembers which panel (module) it belongs to. */
export interface HistoryEntry {
  panelId: string;
  ref: BibleRef;
}

export interface ExplicitNavigationEvent {
  panelId: string;
  ref: BibleRef;
  revision: number;
}

export type SidebarTab = 'library' | 'install' | 'search' | 'bookmarks' | 'notes' | 'settings';

export type WorkspaceTab = OpenPanel | WordStudyPanel;

export function isPanelReader(tab: WorkspaceTab): tab is OpenPanel {
  return 'moduleId' in tab && 'chapter' in tab;
}

export function isPanelWordStudy(tab: WorkspaceTab): tab is WordStudyPanel {
  return 'sourceModuleId' in tab && 'selection' in tab;
}

@Injectable({ providedIn: 'root' })
export class AppState {
  private readonly bibleService = inject(BibleService);
  private switchOperationSeq = 0;
  private switchOperation: {
    id: number;
    panelId: string;
    destinationModuleId: string;
    sourceRef: BibleRef;
  } | null = null;

  // ── Layout ────────────────────────────────────────────────────────────────
  readonly activeSidebarTab = signal<SidebarTab>('library');
  readonly sidebarOpen = signal(true);
  readonly commentaryOpen = signal(true);

  // ── Reader panels ─────────────────────────────────────────────────────────
  readonly openPanels = signal<OpenPanel[]>([]);
  readonly wordStudyPanels = signal<WordStudyPanel[]>([]);
  readonly activePanelId = signal<string | null>(null);
  /** Incremented for explicit navigation (selectors, history, search, bookmarks, notes). */
  readonly navigationRevision = signal(0);
  readonly explicitNavigation = signal<ExplicitNavigationEvent | null>(null);

  readonly activeCommentaryModule = signal<string | null>(null);
  readonly installedModules = signal<Module[]>([]);

  // ── Module refresh coordination ───────────────────────────────────────────
  /**
   * Generation counter incremented after each successful module list refresh.
   * Used to prevent stale responses from older operations from rolling back
   * state from newer operations.
   */
  readonly refreshGenerationCounter = signal<number>(0);

  /**
   * Flag set when module list refresh fails. Allows UI to show retry UI.
   * Cleared when next refresh succeeds.
   */
  readonly refreshFailed = signal<boolean>(false);

  // ── Navigation history ────────────────────────────────────────────────────
  private readonly _history = signal<HistoryEntry[]>([]);
  private readonly _historyPos = signal(-1);

  readonly canGoBack = computed(() => {
    const open = new Set(this.openPanels().map(p => p.id));
    return this._history().slice(0, Math.max(this._historyPos(), 0)).some(e => open.has(e.panelId));
  });
  readonly canGoForward = computed(() => {
    const open = new Set(this.openPanels().map(p => p.id));
    return this._history().slice(this._historyPos() + 1).some(e => open.has(e.panelId));
  });

  // ── Reader options ────────────────────────────────────────────────────────
  readonly filterOptions = signal<FilterOptions>({ ...DEFAULT_FILTER_OPTIONS });
  readonly displayOptions = signal<DisplayOptions>({ ...DEFAULT_DISPLAY_OPTIONS });

  // ── Status ────────────────────────────────────────────────────────────────
  /**
   * Engine ready state: true when local SWORD engine is initialized and ready.
   * This does not reflect network connectivity; modules can be read offline.
   * Actual network detection deferred to future implementation.
   */
  readonly engineReady = signal(true);
  readonly statusRef = signal<BibleRef | null>(null);
  readonly switchError = signal<string | null>(null);
  readonly switchingPanelId = signal<string | null>(null);

  // ── Computed ──────────────────────────────────────────────────────────────
  readonly activePanel = computed(() =>
    this.openPanels().find(p => p.id === this.activePanelId()) ?? null
  );

  readonly activeWordStudyPanel = computed(() =>
    this.wordStudyPanels().find(p => p.id === this.activePanelId()) ?? null
  );

  readonly allOpenPanels = computed(() => [
    ...this.openPanels(),
    ...this.wordStudyPanels(),
  ]);

  /**
   * Engine availability for status bar display.
   * Returns true when engine is ready (local Bible reading capability available).
   * Returns false when engine is unavailable.
   * Does NOT reflect actual network connectivity or download availability.
   * Offline reading of installed modules is fully supported.
   */
  readonly engineAvailable = computed(() => this.engineReady());

  readonly statusLabel = computed(() => {
    const ref = this.statusRef();
    return ref ? formatRef(ref) : '';
  });

  /** Actual verse numbers of the chapter shown (may be sparse) — drives the BookNav verse dropdown. */
  readonly activePanelVerseIds = computed(() =>
    this.activePanel()?.chapter?.verses.map(v => v.verse) ?? []
  );

  // ── Panel management ──────────────────────────────────────────────────────

  openModule(module: Module, ref: BibleRef): void {
    const existing = this.openPanels().find(p => p.moduleId === module.id);
    if (existing) {
      this.activePanelId.set(existing.id);
      this.navigateTo(ref);
      return;
    }
    const id = `${module.id}-${Date.now()}`;
    const panel: OpenPanel = {
      id,
      moduleId: module.id,
      moduleName: module.name,
      ref,
      chapter: null,
      loading: false,
    };
    this.openPanels.update(ps => [...ps, panel]);
    this.activePanelId.set(id);
    this.navigateTo(ref);
  }

  updatePanel(id: string, partial: Partial<OpenPanel>): void {
    this.openPanels.update(ps =>
      ps.map(p => p.id === id ? { ...p, ...partial } : p)
    );
  }

  closePanel(id: string): void {
    if (this.switchOperation?.panelId === id) this.cancelSwitchOperation(id);
    this.openPanels.update(ps => ps.filter(p => p.id !== id));
    this.wordStudyPanels.update(ps => ps.filter(p => p.id !== id));
    if (this.activePanelId() === id) {
      const remaining = this.allOpenPanels();
      this.activePanelId.set(remaining.at(-1)?.id ?? null);
    }
  }

  /**
   * Close all panels for a module and handle cascading state:
   * - Remove all open panels for the module
   * - Prune history entries for closed panels
   * - Adjust history position to stay valid
   * - Switch active panel to a surviving panel, or null
   * - Clear commentary if it was set to this module
   */
  closeModulePanels(moduleId: string): void {
    const activeSwitch = this.switchOperation;
    if (activeSwitch &&
      (activeSwitch.destinationModuleId === moduleId ||
        this.openPanels().some(p => p.id === activeSwitch.panelId && p.moduleId === moduleId))) {
      this.cancelSwitchOperation(activeSwitch.panelId);
    }
    // Collect all panels that belong to this module (by panel ID)
    const panelsToClose = this.openPanels()
      .filter(p => p.moduleId === moduleId)
      .map(p => p.id);

    // Remove all panels for this module
    this.openPanels.update(ps => ps.filter(p => p.moduleId !== moduleId));

    // If the active panel was closed, switch to a surviving panel
    if (panelsToClose.includes(this.activePanelId() ?? '')) {
      const remaining = this.openPanels();
      this.activePanelId.set(remaining.at(-1)?.id ?? null);
    }

    // Clear commentary if it was set to this module
    if (this.activeCommentaryModule() === moduleId) {
      this.activeCommentaryModule.set(null);
    }

    // Prune history entries for closed panels and adjust position
    const panelSet = new Set(panelsToClose);
    const history = this._history();
    const prunedHistory = history.filter(e => !panelSet.has(e.panelId));
    
    // Remap history cursor position based on removed entries
    // If entries before the cursor are removed, the cursor position shifts down
    let newPos = this._historyPos();
    
    if (prunedHistory.length === 0) {
      // No history remains, reset cursor to -1 (invalid)
      newPos = -1;
    } else if (newPos >= history.length) {
      // Cursor was out of bounds, clamp it
      newPos = prunedHistory.length - 1;
    } else {
      // Count how many removed entries were at or before the original cursor
      let removedBeforeOrAt = 0;
      for (let i = 0; i <= newPos && i < history.length; i++) {
        if (panelSet.has(history[i].panelId)) {
          removedBeforeOrAt++;
        }
      }
      
      // Check if the entry at cursor was removed
      const cursorEntryRemoved = newPos < history.length && panelSet.has(history[newPos].panelId);
      
      if (cursorEntryRemoved) {
        // The cursor entry itself was removed
        // Move to the next non-removed entry if available
        // Otherwise move to the last remaining entry before cursor
        const newCursorIdx = newPos - removedBeforeOrAt + 1;
        newPos = Math.max(-1, Math.min(newCursorIdx, prunedHistory.length - 1));
      } else {
        // The cursor entry was not removed, just adjust for entries removed before it
        newPos = newPos - (removedBeforeOrAt);
        // Ensure we don't exceed bounds
        if (newPos >= prunedHistory.length) {
          newPos = prunedHistory.length - 1;
        }
      }
    }
    
    this._history.set(prunedHistory);
    this._historyPos.set(newPos);

    // Sync statusRef to the surviving active panel, or null when no panels remain
    const newActive = this.openPanels().find(p => p.id === (this.activePanelId() ?? ''));
    this.statusRef.set(newActive?.ref ?? null);
  }

  // ── Word Study panels ─────────────────────────────────────────────────────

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
      const remaining = [...this.openPanels(), ...this.wordStudyPanels()];
      this.activePanelId.set(remaining.at(-1)?.id ?? null);
    }
  }

  updateWordStudyPanel(id: string, partial: Partial<WordStudyPanel>): void {
    this.wordStudyPanels.update(ps =>
      ps.map(p => p.id === id ? { ...p, ...partial } : p)
    );
  }

  // ── Navigation ────────────────────────────────────────────────────────────

  async switchPanelModule(panelId: string, requested: Module): Promise<boolean> {
    const panel = this.openPanels().find(p => p.id === panelId);
    if (!panel) return false;

    if (panel.moduleId === requested.id) {
      this.cancelSwitchOperation(panelId);
      this.switchError.set(null);
      return true;
    }

    const destination = this.installedModules().find(m =>
      m.id === requested.id &&
      m.module_type === 'Bible' &&
      m.installed
    );
    if (!destination) {
      this.switchError.set(`${requested.name} is not an installed Bible translation.`);
      return false;
    }

    const operationId = ++this.switchOperationSeq;
    this.switchOperation = {
      id: operationId,
      panelId,
      destinationModuleId: destination.id,
      sourceRef: { ...panel.ref },
    };
    this.switchingPanelId.set(panelId);
    this.switchError.set(null);

    const isCurrent = () => {
      const activeSwitch = this.switchOperation;
      const panelNow = this.openPanels().find(p => p.id === panelId);
      return activeSwitch?.id === operationId &&
        this.activePanelId() === panelId &&
        this.switchingPanelId() === panelId &&
        !!panelNow &&
        panelNow.ref.book === activeSwitch.sourceRef.book &&
        panelNow.ref.chapter === activeSwitch.sourceRef.chapter &&
        panelNow.ref.verse === activeSwitch.sourceRef.verse &&
        this.installedModules().some(m =>
          m.id === destination.id &&
          m.module_type === 'Bible' &&
          m.installed
        );
    };

    try {
      const books = await this.bibleService.listBooks(destination.id);
      if (!isCurrent()) return false;

      const ref = { ...this.switchOperation!.sourceRef };
      const book = books.find(b => b.id === ref.book);
      if (!book) {
        this.switchError.set(
          `${destination.name} does not contain ${ref.book}; the current passage was kept.`
        );
        return false;
      }
      if (ref.chapter < 1 || ref.chapter > book.chapters) {
        this.switchError.set(
          `${destination.name} does not contain ${ref.book} chapter ${ref.chapter}; the current passage was kept.`
        );
        return false;
      }

      const chapter = await this.bibleService.getChapter(destination.id, ref.book, ref.chapter);
      if (!isCurrent()) return false;
      if (chapter.module_id && chapter.module_id !== destination.id) {
        this.switchError.set(
          `${destination.name} returned a chapter for a different module; the current passage was kept.`
        );
        return false;
      }
      if (chapter.book !== ref.book || chapter.chapter !== ref.chapter) {
        this.switchError.set(
          `${destination.name} returned a different passage; the current passage was kept.`
        );
        return false;
      }

      if (!chapter.verses.some(v => v.verse === ref.verse)) {
        this.switchError.set(
          `${destination.name} does not contain ${ref.book} ${ref.chapter}:${ref.verse}; the current passage was kept.`
        );
        return false;
      }

      this.updatePanel(panelId, {
        moduleId: destination.id,
        moduleName: destination.name,
        ref: { ...ref },
        chapter,
        loading: false,
        loadedChapters: [chapter],
        readerAnchor: undefined,
      });

      this.navigationRevision.update(v => v + 1);
      this.explicitNavigation.set({
        panelId,
        ref: { ...ref },
        revision: this.navigationRevision(),
      });
      if (this.activePanelId() === panelId) this.statusRef.set({ ...ref });
      return true;
    } catch (e) {
      if (!isCurrent()) return false;
      const message = e instanceof Error ? e.message : String(e);
      this.switchError.set(
        `Could not load ${destination.name}: ${message}. The current passage was kept.`
      );
      return false;
    } finally {
      if (this.switchOperation?.id === operationId) {
        this.cancelSwitchOperation(panelId);
      }
    }
  }

  navigateTo(ref: BibleRef): void {
    const panelId = this.activePanelId();
    if (panelId) this.cancelSwitchOperation(panelId);
    if (panelId) {
      const pos = this._historyPos();
      const history = this._history().slice(0, pos + 1);
      this._history.set([...history, { panelId, ref }]);
      this._historyPos.set(history.length);
      this.updatePanel(panelId, { ref });
      this.navigationRevision.update(v => v + 1);
      this.explicitNavigation.set({
        panelId,
        ref: { ...ref },
        revision: this.navigationRevision(),
      });
    }
    this.statusRef.set(ref);
  }

  goBack(): BibleRef | null { return this.step(-1); }
  goForward(): BibleRef | null { return this.step(1); }

  /** Moves through history, skipping entries whose panel has been closed. */
  private step(dir: -1 | 1): BibleRef | null {
    const history = this._history();
    let pos = this._historyPos() + dir;
    while (pos >= 0 && pos < history.length &&
           !this.openPanels().some(p => p.id === history[pos].panelId)) {
      pos += dir;
    }
    if (pos < 0 || pos >= history.length) return null;
    const { panelId, ref } = history[pos];
    if (this.switchOperation && this.switchOperation.panelId !== panelId) {
      this.cancelSwitchOperation(this.switchOperation.panelId);
    }
    this.cancelSwitchOperation(panelId);
    this._historyPos.set(pos);
    this.activePanelId.set(panelId);
    this.updatePanel(panelId, { ref });
    this.statusRef.set(ref);
    this.navigationRevision.update(v => v + 1);
    this.explicitNavigation.set({
      panelId,
      ref: { ...ref },
      revision: this.navigationRevision(),
    });
    return ref;
  }

  private cancelSwitchOperation(panelId: string): void {
    if (this.switchOperation?.panelId === panelId) {
      this.switchOperation = null;
    }
    if (this.switchingPanelId() === panelId) this.switchingPanelId.set(null);
  }
}
