import {
  Component, DestroyRef, ElementRef, EnvironmentInjector, ViewChild,
  afterNextRender, computed, effect, inject, input, signal, untracked,
} from '@angular/core';
import { OpenPanel, AppState, ExplicitNavigationEvent } from '../../core/state/app.state';
import { BibleService } from '../../core/services';
import { BibleRef, Chapter, WordSelection } from '../../core/models';

interface ContextMenuState {
  x: number;
  y: number;
  selection: string;
  verseId: string;
  book: string;
  chapter: number;
  verse: number;
}

interface ReaderSession {
  panelId: string;
  moduleId: string;
  book: string;
  generation: number;
}

interface RequestRecord {
  requestId: symbol;
  panelId: string;
  moduleId: string;
  book: string;
  chapter: number;
  generation: number;
  fromTop: boolean;
  fromBottom: boolean;
  explicitVerse: number | null;
  explicitRevision: number | null;
  loadingOwner: boolean;
}

interface ScrollAnchor {
  verseId: string;
  top: number;
}

interface DeferredRenderOwner {
  panelId: string;
  moduleId: string;
  book: string;
  generation: number;
  navigationRevision: number;
}

interface ProgrammaticScrollOwner {
  panelId: string;
  moduleId: string;
  book: string;
  generation: number;
  token: number;
}

@Component({
  selector: 'app-reader-panel',
  templateUrl: './reader-panel.component.html',
  styleUrl: './reader-panel.component.scss',
})
export class ReaderPanelComponent {
  readonly panel = input.required<OpenPanel>();

  protected readonly state = inject(AppState);
  private readonly bibleService = inject(BibleService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(EnvironmentInjector);

  @ViewChild('scrollContainer') scrollContainer?: ElementRef<HTMLDivElement>;
  @ViewChild('topSentinel') topSentinel?: ElementRef<HTMLDivElement>;
  @ViewChild('bottomSentinel') bottomSentinel?: ElementRef<HTMLDivElement>;
  @ViewChild('scriptureEl') scriptureEl?: ElementRef<HTMLDivElement>;

  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly topError = signal<string | null>(null);
  protected readonly bottomError = signal<string | null>(null);
  protected readonly loadedChapters = signal<Chapter[]>([]);
  protected readonly selectedChapter = signal<number | null>(null);
  protected readonly selectedVerse = signal<number | null>(null);
  protected readonly contextMenu = signal<ContextMenuState | null>(null);
  protected readonly baseFontSize = computed(() =>
    12 + (this.state.displayOptions().font_size - 1) * 2
  );

  private readonly pending = new Map<string, RequestRecord>();
  private readonly chapterCounts = new Map<string, number>();
  private readonly metadataRequests = new Map<string, Promise<number | null>>();
  private readonly consumedEventRevisions = new Set<number>();

  private session: ReaderSession | null = null;
  private destroyed = false;
  private observer: IntersectionObserver | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private scrollFrame: number | null = null;
  private deliberateSelection: { chapter: number; verse: number } | null = null;
  private explicitDestination: { revision: number; ref: BibleRef } | null = null;
  private programmaticScroll: ProgrammaticScrollOwner | null = null;
  private programmaticScrollToken = 0;

  constructor() {
    effect(() => {
      const panel = this.panel();
      const activeId = this.state.activePanelId();
      const event = this.state.explicitNavigation();
      untracked(() => {
        if (activeId !== panel.id) return;
        this.activateSessionIfNeeded();
        if (!event || event.panelId !== panel.id) return;
        if (this.consumedEventRevisions.has(event.revision)) return;
        this.handleExplicitNavigation(event);
      });
    });

    effect(() => {
      this.state.displayOptions().font_size;
      untracked(() => {
        afterNextRender(() => this.reevaluateLoading(), { injector: this.injector });
      });
    });

    this.destroyRef.onDestroy(() => {
      this.destroyed = true;
      this.observer?.disconnect();
      this.resizeObserver?.disconnect();
      if (this.scrollFrame !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(this.scrollFrame);
      }
      this.pending.clear();
      this.metadataRequests.clear();
      this.session = null;
      this.programmaticScroll = null;
    });
  }

  ngAfterViewInit(): void {
    this.setupObservers();
    this.debug('after-view-init', this.geometrySnapshot());
  }

  protected chapterId(ch: Chapter): string {
    return this.chapterKey(this.panel().moduleId, ch.book, ch.chapter);
  }

  protected verseId(ch: Chapter, verse: number): string {
    return `${this.chapterId(ch)}|${verse}`;
  }

  protected selectVerse(chapter: number, verse: number): void {
    const panel = this.panel();
    this.deliberateSelection = { chapter, verse };
    this.selectedChapter.set(chapter);
    this.selectedVerse.set(verse);
    const activeChapter = this.findLoadedChapter(chapter);
    const ref: BibleRef = { ...panel.ref, chapter, verse };
    this.state.updatePanel(panel.id, { ref, chapter: activeChapter ?? panel.chapter });
    this.state.statusRef.set(ref);
  }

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

    const verseId = verseSpan.dataset['verseId']!;
    const verse = parseInt(verseSpan.dataset['verse'] || '0', 10);
    const chapter = this.selectedChapter() || this.panel().ref.chapter;
    const book = this.panel().ref.book;

    const startOffset = this.getTextOffset(range.startContainer, range.startOffset, verseSpan);
    const endOffset = this.getTextOffset(range.endContainer, range.endOffset, verseSpan);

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

  protected closeContextMenu(): void {
    this.contextMenu.set(null);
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

  protected retryTop(): void {
    this.topError.set(null);
    void this.loadAdjacent('top');
  }

  protected retryBottom(): void {
    this.bottomError.set(null);
    void this.loadAdjacent('bottom');
  }

  protected onScroll(): void {
    const session = this.session;
    if (!session) return;
    if (this.consumeProgrammaticScroll(session)) {
      this.reevaluateLoading();
      return;
    }
    if (typeof requestAnimationFrame !== 'function') {
      this.updatePassiveReference(session);
      this.reevaluateLoading();
      return;
    }
    if (this.scrollFrame !== null) return;
    const snap = { ...session };
    this.scrollFrame = requestAnimationFrame(() => {
      this.scrollFrame = null;
      if (!this.sessionMatches(snap)) return;
      this.updatePassiveReference(snap);
      this.reevaluateLoading();
    });
  }

  private activateSessionIfNeeded(): void {
    const p = this.panel();
    const currentKey = `${p.id}|${p.moduleId}|${p.ref.book}`;
    const previousKey = this.session
      ? `${this.session.panelId}|${this.session.moduleId}|${this.session.book}`
      : '';
    if (currentKey === previousKey) return;

    const generation = (this.session?.generation ?? 0) + 1;
    this.session = { panelId: p.id, moduleId: p.moduleId, book: p.ref.book, generation };
    this.explicitDestination = null;
    this.pending.clear();
    this.metadataRequests.clear();
    this.programmaticScroll = null;
    this.error.set(null);
    this.topError.set(null);
    this.bottomError.set(null);
    this.loading.set(false);
    this.deliberateSelection = null;
    this.selectedChapter.set(p.ref.chapter);
    this.selectedVerse.set(p.ref.verse || null);
    this.loadedChapters.set(
      (p.loadedChapters ?? [])
        .filter(ch => this.chapterMatchesSession(ch, this.session!))
        .sort((a, b) => a.chapter - b.chapter)
    );

    const existing = this.findLoadedChapter(p.ref.chapter);
    if (existing) {
      this.activateChapter(existing, p.ref.verse);
      this.restoreSavedAnchor();
    } else {
      void this.ensureChapter(p.ref.chapter, {
        explicitVerse: p.ref.verse,
        loadingOwner: true,
      });
    }
  }

  private handleExplicitNavigation(event: ExplicitNavigationEvent): void {
    const p = this.panel();
    const target = event.ref;
    if (target.book !== p.ref.book || target.chapter !== p.ref.chapter || target.verse !== p.ref.verse) {
      return;
    }
    this.consumedEventRevisions.add(event.revision);
    this.deliberateSelection = null;
    this.explicitDestination = {
      revision: event.revision,
      ref: { ...event.ref },
    };

    this.activateSessionIfNeeded();
    if (!this.sessionMatches(this.session)) return;

    const loaded = this.loadedChapters();
    if (loaded.length) {
      const min = loaded[0].chapter;
      const max = loaded[loaded.length - 1].chapter;
      if (target.chapter < min || target.chapter > max) {
        this.loadedChapters.set([]);
        this.state.updatePanel(p.id, { loadedChapters: [], chapter: null });
      }
    }

    const existing = this.findLoadedChapter(target.chapter);
    if (existing) {
      this.activateChapter(existing, target.verse);
      this.scrollToVerse(target.chapter, target.verse, event.revision);
      return;
    }

    void this.ensureChapter(target.chapter, {
      explicitVerse: target.verse,
      explicitRevision: event.revision,
      loadingOwner: true,
    });
  }

  private setupObservers(): void {
    const container = this.scrollContainer?.nativeElement;
    if (!container) {
      this.debug('observer-skip-no-container');
      return;
    }

    this.observer?.disconnect();
    if (typeof IntersectionObserver !== 'undefined') {
      this.observer = new IntersectionObserver(entries => {
        for (const entry of entries) {
          this.debug('observer-entry', {
            isIntersecting: entry.isIntersecting,
            target: this.describeElement(entry.target as Element),
          });
          if (!entry.isIntersecting) continue;
          if (!this.session) continue;
          if (entry.target === this.topSentinel?.nativeElement) void this.loadAdjacent('top');
          if (entry.target === this.bottomSentinel?.nativeElement) void this.loadAdjacent('bottom');
        }
      }, { root: container, rootMargin: '800px 0px', threshold: 0 });
      if (this.topSentinel) this.observer.observe(this.topSentinel.nativeElement);
      if (this.bottomSentinel) this.observer.observe(this.bottomSentinel.nativeElement);
      this.debug('observer-init', {
        root: this.describeElement(container),
        topObserved: !!this.topSentinel,
        bottomObserved: !!this.bottomSentinel,
      });
    }

    this.resizeObserver?.disconnect();
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.reevaluateLoading());
      this.resizeObserver.observe(container);
    }
  }

  private async loadAdjacent(side: 'top' | 'bottom'): Promise<void> {
    const session = this.session;
    this.debug('load-adjacent-start', {
      side,
      session: this.sessionSummary(session),
      loadedChapters: this.loadedChapters().map(ch => ch.chapter),
      topError: this.topError(),
      bottomError: this.bottomError(),
    });
    if (!session) return;
    if (side === 'top' && this.topError()) return;
    if (side === 'bottom' && this.bottomError()) return;
    const loaded = this.loadedChapters();
    if (!loaded.length) return;

    const chapter = side === 'top'
      ? loaded[0].chapter - 1
      : loaded[loaded.length - 1].chapter + 1;
    if (chapter < 1) return;

    const max = await this.loadBoundary(session);
    if (!this.sessionMatches(session)) return;
    if (max === null) {
      const message = 'Unable to read chapter boundaries. Retry to continue loading.';
      if (side === 'top') this.topError.set(message);
      else this.bottomError.set(message);
      this.debug('load-adjacent-metadata-failed', { side, chapter });
      return;
    }
    if (chapter > max) {
      this.debug('load-adjacent-out-of-boundary', { side, chapter, max });
      return;
    }

    this.debug('load-adjacent-request', { side, chapter, max });
    await this.ensureChapter(chapter, {
      fromTop: side === 'top',
      fromBottom: side === 'bottom',
      loadingOwner: false,
    });
  }

  private async loadBoundary(session: ReaderSession): Promise<number | null> {
    const key = `${session.moduleId}|${session.book}`;
    const cached = this.chapterCounts.get(key);
    if (cached !== undefined) return cached;

    let request = this.metadataRequests.get(key);
    if (!request) {
      request = (async () => {
        try {
          const books = await this.bibleService.listBooks(session.moduleId);
          if (!this.sessionMatches(session)) return null;
          const found = books.find(b => b.id === session.book);
          if (!found) return null;
          this.chapterCounts.set(key, found.chapters);
          return found.chapters;
        } catch {
          return null;
        } finally {
          if (this.metadataRequests.get(key) === request) this.metadataRequests.delete(key);
        }
      })();
      this.metadataRequests.set(key, request);
    }
    return request;
  }

  private async ensureChapter(
    chapter: number,
    options: {
      fromTop?: boolean;
      fromBottom?: boolean;
      explicitVerse?: number;
      explicitRevision?: number;
      loadingOwner: boolean;
    },
  ): Promise<void> {
    const session = this.session;
    if (!session) return;
    if (this.findLoadedChapter(chapter)) return;

    const key = this.chapterKey(session.moduleId, session.book, chapter);
    this.debug('ensure-chapter-start', {
      chapter,
      key,
      options,
      session: this.sessionSummary(session),
      pending: [...this.pending.keys()],
    });
    const existing = this.pending.get(key);
    if (existing) {
      existing.fromTop ||= !!options.fromTop;
      existing.fromBottom ||= !!options.fromBottom;
      if (options.explicitVerse !== undefined) existing.explicitVerse = options.explicitVerse;
      if (options.explicitRevision !== undefined) {
        existing.explicitRevision = options.explicitRevision;
      }
      existing.loadingOwner ||= options.loadingOwner;
      if (existing.loadingOwner) this.loading.set(true);
      this.debug('ensure-chapter-reuse-pending', {
        chapter,
        key,
        explicitVerse: existing.explicitVerse,
        explicitRevision: existing.explicitRevision,
      });
      return;
    }

    const record: RequestRecord = {
      requestId: Symbol(),
      panelId: session.panelId,
      moduleId: session.moduleId,
      book: session.book,
      chapter,
      generation: session.generation,
      fromTop: !!options.fromTop,
      fromBottom: !!options.fromBottom,
      explicitVerse: options.explicitVerse ?? null,
      explicitRevision: options.explicitRevision ?? null,
      loadingOwner: options.loadingOwner,
    };
    this.pending.set(key, record);
    if (record.loadingOwner) {
      this.loading.set(true);
      this.error.set(null);
    }

    try {
      const ch = await this.bibleService.getChapter(record.moduleId, record.book, record.chapter);
      if (!this.recordIsCurrent(record, key)) {
        this.debug('ensure-chapter-reject-stale-record', { key, record });
        return;
      }
      if (record.explicitVerse !== null) {
        if (record.explicitRevision !== null) {
          if (!this.explicitRecordStillCurrent(record)) {
            this.debug('ensure-chapter-reject-explicit-mismatch', { key, record, explicitDestination: this.explicitDestination });
            return;
          }
        } else {
          const latest = this.panel().ref;
          if (latest.book !== record.book || latest.chapter !== record.chapter) {
            this.debug('ensure-chapter-reject-latest-ref-mismatch', { key, latest, record });
            return;
          }
        }
      }
      if (!this.chapterMatchesRequest(ch, record)) {
        this.debug('ensure-chapter-reject-chapter-mismatch', { key, chapter: ch.chapter, book: ch.book, record });
        return;
      }

      const anchor = record.fromTop ? this.captureTopAnchor() : null;
      this.insertChapter(ch, record);
      if (anchor && record.fromTop) {
        this.restoreTopAnchor(anchor, {
          panelId: record.panelId,
          moduleId: record.moduleId,
          book: record.book,
          generation: record.generation,
          navigationRevision: this.state.navigationRevision(),
        });
      }
      if (record.fromTop) this.topError.set(null);
      if (record.fromBottom) this.bottomError.set(null);
      if (record.explicitVerse !== null) {
        if (record.explicitRevision !== null) {
          const destinationVerse = this.explicitDestination?.ref.verse || record.explicitVerse;
          if (this.explicitRecordStillCurrent(record)) {
            this.activateChapter(ch, destinationVerse);
            this.scrollToVerse(record.chapter, destinationVerse, record.explicitRevision);
          }
        } else {
          const latest = this.panel().ref;
          if (latest.book === record.book && latest.chapter === record.chapter) {
            const targetVerse = latest.verse || record.explicitVerse;
            this.activateChapter(ch, targetVerse);
            this.scrollToVerse(record.chapter, targetVerse);
          }
        }
      }
      afterNextRender(() => this.reevaluateLoading(), { injector: this.injector });
      this.debug('ensure-chapter-success', {
        key,
        insertedChapter: ch.chapter,
        loadedChapters: this.loadedChapters().map(loaded => loaded.chapter),
      });
    } catch (e) {
      if (!this.recordIsCurrent(record, key)) return;
      if (record.explicitVerse !== null) {
        if (record.explicitRevision !== null) {
          if (!this.explicitRecordStillCurrent(record)) return;
        } else {
          const latest = this.panel().ref;
          if (latest.book !== record.book || latest.chapter !== record.chapter) return;
        }
      }
      const message = e instanceof Error ? e.message : String(e);
      this.debug('ensure-chapter-failed', { key, message, record });
      if (record.loadingOwner) {
        this.error.set(message);
        this.loadedChapters.set([]);
        this.state.updatePanel(this.panel().id, { chapter: null, loadedChapters: [] });
      } else if (record.fromTop) {
        this.topError.set(message);
      } else if (record.fromBottom) {
        this.bottomError.set(message);
      }
    } finally {
      if (this.pending.get(key)?.requestId === record.requestId) this.pending.delete(key);
      this.loading.set([...this.pending.values()].some(r => r.loadingOwner));
    }
  }

  private insertChapter(chapter: Chapter, record: RequestRecord): void {
    if (!this.shouldInsertAdjacent(chapter.chapter, record)) {
      this.debug('insert-chapter-reject-obsolete-adjacent', {
        chapter: chapter.chapter,
        record,
        loadedChapters: this.loadedChapters().map(ch => ch.chapter),
      });
      return;
    }

    const ordered = [...this.loadedChapters()]
      .filter(ch => this.chapterMatchesSession(ch, this.session!))
      .filter(ch => ch.chapter !== chapter.chapter)
      .concat(chapter)
      .sort((a, b) => a.chapter - b.chapter);

    // Keep only the contiguous run around the explicit chapter/reference chapter.
    const target = record.explicitVerse !== null ? record.chapter : this.panel().ref.chapter;
    const contiguous = this.contiguousRun(ordered, target, chapter.chapter);
    this.loadedChapters.set(contiguous);
    this.state.updatePanel(this.panel().id, { loadedChapters: contiguous });
  }

  private contiguousRun(chapters: Chapter[], targetChapter: number, fallbackChapter: number): Chapter[] {
    if (!chapters.length) return chapters;
    let fallback: Chapter[] | null = null;
    let start = 0;
    for (let i = 1; i <= chapters.length; i++) {
      if (i === chapters.length || chapters[i].chapter !== chapters[i - 1].chapter + 1) {
        const segment = chapters.slice(start, i);
        if (segment.some(ch => ch.chapter === targetChapter)) return segment;
        if (segment.some(ch => ch.chapter === fallbackChapter)) fallback = segment;
        start = i;
      }
    }
    return fallback ?? [chapters.find(ch => ch.chapter === fallbackChapter) ?? chapters[0]];
  }

  private recordIsCurrent(record: RequestRecord, key: string): boolean {
    const active = this.pending.get(key);
    if (!active || active.requestId !== record.requestId) return false;
    if (!this.session) return false;
    return this.session.panelId === record.panelId &&
      this.session.moduleId === record.moduleId &&
      this.session.book === record.book &&
      this.session.generation === record.generation &&
      this.state.activePanelId() === record.panelId &&
      this.state.openPanels().some(p => p.id === record.panelId);
  }

  private chapterMatchesRequest(ch: Chapter, record: RequestRecord): boolean {
    return (ch.module_id === undefined || ch.module_id === record.moduleId) &&
      ch.book === record.book &&
      ch.chapter === record.chapter;
  }

  private chapterMatchesSession(ch: Chapter, session: ReaderSession): boolean {
    return (ch.module_id === undefined || ch.module_id === session.moduleId) &&
      ch.book === session.book;
  }

  private findLoadedChapter(chapter: number): Chapter | null {
    return this.loadedChapters().find(ch => ch.chapter === chapter) ?? null;
  }

  private activateChapter(chapter: Chapter, requestedVerse: number): void {
    const actual = chapter.verses.some(v => v.verse === requestedVerse)
      ? requestedVerse
      : (chapter.verses[0]?.verse ?? 0);
    const ref: BibleRef = { book: chapter.book, chapter: chapter.chapter, verse: actual };
    this.selectedChapter.set(chapter.chapter);
    this.selectedVerse.set(actual || null);
    this.state.updatePanel(this.panel().id, {
      ref,
      chapter,
      loadedChapters: this.loadedChapters(),
    });
    this.state.statusRef.set(ref);
    this.error.set(null);
  }

  private scrollToVerse(chapter: number, verse: number, explicitRevision?: number | null): void {
    const session = this.session;
    if (!session) return;
    afterNextRender(() => {
      if (!this.sessionMatches(session)) return;
      if (explicitRevision !== undefined && explicitRevision !== null) {
        const destination = this.explicitDestination;
        if (!destination || destination.revision !== explicitRevision) return;
      }
      const container = this.scrollContainer?.nativeElement;
      if (!container) return;
      let target: HTMLElement | null = null;
      if (verse > 0) {
        target = container.querySelector(
          `[data-verse-id="${session.moduleId}|${session.book}|${chapter}|${verse}"]`
        ) as HTMLElement | null;
      }
      target ??= container.querySelector(
        `[data-chapter="${this.chapterKey(session.moduleId, session.book, chapter)}"]`
      ) as HTMLElement | null;
      if (!target) return;
      const containerRect = container.getBoundingClientRect();
      const rect = target.getBoundingClientRect();
      this.applyProgrammaticScroll(session, () => {
        container.scrollTop += rect.top - containerRect.top - 24;
      });
    }, { injector: this.injector });
  }

  private captureTopAnchor(): ScrollAnchor | null {
    const container = this.scrollContainer?.nativeElement;
    if (!container) return null;
    const containerRect = container.getBoundingClientRect();
    const verses = Array.from(container.querySelectorAll<HTMLElement>('[data-verse-id]'));
    for (const verse of verses) {
      const rect = verse.getBoundingClientRect();
      if (rect.bottom >= containerRect.top) {
        const verseId = verse.dataset['verseId'];
        if (verseId) return { verseId, top: rect.top };
      }
    }
    return null;
  }

  private restoreTopAnchor(anchor: ScrollAnchor, owner: DeferredRenderOwner): void {
    afterNextRender(() => {
      if (!this.deferredOwnerStillCurrent(owner)) return;
      const container = this.scrollContainer?.nativeElement;
      if (!container) return;
      const el = container.querySelector(
        `[data-verse-id="${anchor.verseId}"]`
      ) as HTMLElement | null;
      if (!el) return;
      this.applyProgrammaticScroll(this.session!, () => {
        container.scrollTop += el.getBoundingClientRect().top - anchor.top;
      });
    }, { injector: this.injector });
  }

  private restoreSavedAnchor(): void {
    const panel = this.panel();
    const anchor = panel.readerAnchor;
    const session = this.session;
    if (!anchor || !session) return;
    if (anchor.moduleId !== session.moduleId || anchor.book !== session.book) return;
    const revision = this.state.navigationRevision();
    afterNextRender(() => {
      if (!this.sessionMatches(session)) return;
      if (revision !== this.state.navigationRevision()) return;
      const container = this.scrollContainer?.nativeElement;
      if (!container) return;
      const el = container.querySelector(
        `[data-verse-id="${anchor.moduleId}|${anchor.book}|${anchor.chapter}|${anchor.verse}"]`
      ) as HTMLElement | null;
      if (!el) {
        this.scrollToVerse(panel.ref.chapter, panel.ref.verse);
        return;
      }
      const rect = el.getBoundingClientRect();
      const containerRect = container.getBoundingClientRect();
      this.applyProgrammaticScroll(session, () => {
        container.scrollTop += rect.top - containerRect.top - anchor.relativeOffset;
      });
    }, { injector: this.injector });
  }

  private updatePassiveReference(session: ReaderSession): void {
    const container = this.scrollContainer?.nativeElement;
    if (!container || !this.sessionMatches(session)) return;
    const containerRect = container.getBoundingClientRect();
    const lineY = Math.min(containerRect.top + 24, containerRect.bottom - 1);
    const chapterEls = Array.from(container.querySelectorAll<HTMLElement>('[data-chapter]'));
    let visible: HTMLElement | null = null;
    for (const el of chapterEls) {
      if (el.getBoundingClientRect().top <= lineY) visible = el;
      else break;
    }
    if (!visible) return;
    const parts = visible.dataset['chapter']?.split('|');
    if (!parts || parts[0] !== session.moduleId || parts[1] !== session.book) return;
    const chapterNum = Number(parts[2]);
    const chapter = this.findLoadedChapter(chapterNum);
    if (!chapter) return;

    let verse = chapter.verses[0]?.verse ?? 0;
    let verseTop = visible.getBoundingClientRect().top - containerRect.top;
    for (const verseEl of Array.from(visible.querySelectorAll<HTMLElement>('[data-verse]'))) {
      if (verseEl.getBoundingClientRect().top <= lineY) {
        verse = Number(verseEl.dataset['verse']) || verse;
        verseTop = verseEl.getBoundingClientRect().top - containerRect.top;
      } else break;
    }

    if (!this.deliberateSelection || this.deliberateSelection.chapter === chapterNum) {
      this.selectedChapter.set(chapterNum);
      this.selectedVerse.set(verse || null);
    }

    const ref: BibleRef = { book: session.book, chapter: chapterNum, verse };
    this.state.updatePanel(session.panelId, {
      ref,
      chapter,
      readerAnchor: {
        moduleId: session.moduleId,
        book: session.book,
        chapter: chapterNum,
        verse,
        relativeOffset: verseTop,
      },
    });
    this.state.statusRef.set(ref);
  }

  private reevaluateLoading(): void {
    const container = this.scrollContainer?.nativeElement;
    const session = this.session;
    if (!container || !session) {
      this.debug('reevaluate-skip-no-container-or-session', {
        hasContainer: !!container,
        hasSession: !!session,
      });
      return;
    }
    if (container.clientHeight <= 0) {
      this.debug('reevaluate-skip-zero-height', this.geometrySnapshot());
      return;
    }
    if (!this.sessionMatches(session)) {
      this.debug('reevaluate-skip-session-mismatch', {
        currentSession: this.sessionSummary(this.session),
        incomingSession: this.sessionSummary(session),
      });
      return;
    }

    const root = container.getBoundingClientRect();
    const topRect = this.topSentinel?.nativeElement.getBoundingClientRect();
    const bottomRect = this.bottomSentinel?.nativeElement.getBoundingClientRect();
    if (topRect &&
        topRect.bottom >= root.top - 800 &&
        topRect.top <= root.bottom &&
        !this.topError()) {
      this.debug('reevaluate-trigger-top', this.geometrySnapshot());
      void this.loadAdjacent('top');
    }
    if (bottomRect &&
        bottomRect.top <= root.bottom + 800 &&
        bottomRect.bottom >= root.top &&
        !this.bottomError()) {
      this.debug('reevaluate-trigger-bottom', this.geometrySnapshot());
      void this.loadAdjacent('bottom');
    }
  }

  private chapterKey(moduleId: string, book: string, chapter: number): string {
    return `${moduleId}|${book}|${chapter}`;
  }

  private sessionMatches(session: ReaderSession | null): boolean {
    if (!session || this.destroyed || !this.session) return false;
    const p = this.panel();
    return session.generation === this.session.generation &&
      session.panelId === p.id &&
      session.moduleId === p.moduleId &&
      session.book === p.ref.book &&
      this.state.activePanelId() === p.id;
  }

  private shouldInsertAdjacent(chapter: number, record: RequestRecord): boolean {
    if (record.explicitVerse !== null) return true;
    const loaded = this.loadedChapters();
    if (!loaded.length) return true;
    if (record.fromTop) return chapter === loaded[0].chapter - 1;
    if (record.fromBottom) return chapter === loaded[loaded.length - 1].chapter + 1;
    return true;
  }

  private explicitRecordStillCurrent(record: RequestRecord): boolean {
    const destination = this.explicitDestination;
    if (!destination || record.explicitRevision === null) return false;
    if (destination.revision !== record.explicitRevision) return false;
    if (destination.ref.book !== record.book || destination.ref.chapter !== record.chapter) return false;
    return this.sessionMatches({
      panelId: record.panelId,
      moduleId: record.moduleId,
      book: record.book,
      generation: record.generation,
    });
  }

  private deferredOwnerStillCurrent(owner: DeferredRenderOwner): boolean {
    if (this.destroyed || !this.session) return false;
    if (owner.navigationRevision !== this.state.navigationRevision()) return false;
    return this.sessionMatches({
      panelId: owner.panelId,
      moduleId: owner.moduleId,
      book: owner.book,
      generation: owner.generation,
    });
  }

  private consumeProgrammaticScroll(session: ReaderSession): boolean {
    const lock = this.programmaticScroll;
    if (!lock) return false;
    if (lock.panelId !== session.panelId ||
      lock.moduleId !== session.moduleId ||
      lock.book !== session.book ||
      lock.generation !== session.generation) {
      this.programmaticScroll = null;
      return false;
    }
    this.programmaticScroll = null;
    this.debug('scroll-passive-suppressed-programmatic', {
      token: lock.token,
      session: this.sessionSummary(session),
    });
    return true;
  }

  private applyProgrammaticScroll(session: ReaderSession, mutate: () => void): void {
    if (!this.sessionMatches(session)) return;
    const token = ++this.programmaticScrollToken;
    this.programmaticScroll = {
      panelId: session.panelId,
      moduleId: session.moduleId,
      book: session.book,
      generation: session.generation,
      token,
    };
    mutate();
    afterNextRender(() => {
      if (this.programmaticScroll?.token === token) this.programmaticScroll = null;
    }, { injector: this.injector });
  }

  private debug(event: string, payload?: unknown): void {
    if (!this.debugEnabled()) return;
    // eslint-disable-next-line no-console
    console.debug('[ReaderPanel]', event, payload ?? {});
  }

  private debugEnabled(): boolean {
    const globalDebug = (globalThis as { __VERA_READER_DEBUG__?: boolean }).__VERA_READER_DEBUG__;
    if (globalDebug) return true;
    try {
      return globalThis.localStorage?.getItem('vera.reader.debug') === '1';
    } catch {
      return false;
    }
  }

  private sessionSummary(session: ReaderSession | null): Record<string, unknown> | null {
    if (!session) return null;
    return {
      panelId: session.panelId,
      moduleId: session.moduleId,
      book: session.book,
      generation: session.generation,
    };
  }

  private geometrySnapshot(): Record<string, unknown> {
    const container = this.scrollContainer?.nativeElement ?? null;
    const top = this.topSentinel?.nativeElement ?? null;
    const bottom = this.bottomSentinel?.nativeElement ?? null;
    return {
      session: this.sessionSummary(this.session),
      explicitDestination: this.explicitDestination,
      loadedChapters: this.loadedChapters().map(ch => ch.chapter),
      pendingRequests: [...this.pending.keys()],
      container: container
        ? {
            clientHeight: container.clientHeight,
            scrollHeight: container.scrollHeight,
            scrollTop: container.scrollTop,
            rect: this.rectSnapshot(container.getBoundingClientRect()),
            computedHeight: getComputedStyle(container).height,
            overflowY: getComputedStyle(container).overflowY,
          }
        : null,
      topSentinelRect: top ? this.rectSnapshot(top.getBoundingClientRect()) : null,
      bottomSentinelRect: bottom ? this.rectSnapshot(bottom.getBoundingClientRect()) : null,
      ancestors: container ? this.ancestorSnapshot(container) : [],
    };
  }

  private ancestorSnapshot(el: HTMLElement): Array<Record<string, unknown>> {
    const rows: Array<Record<string, unknown>> = [];
    let current: HTMLElement | null = el.parentElement;
    let depth = 0;
    while (current && depth < 8) {
      const computed = getComputedStyle(current);
      rows.push({
        depth,
        node: this.describeElement(current),
        clientHeight: current.clientHeight,
        scrollHeight: current.scrollHeight,
        computedHeight: computed.height,
        overflowY: computed.overflowY,
        display: computed.display,
      });
      current = current.parentElement;
      depth += 1;
    }
    return rows;
  }

  private describeElement(el: Element): string {
    const classes = (el as HTMLElement).className;
    const classSuffix = typeof classes === 'string' && classes.length ? `.${classes.split(/\s+/).join('.')}` : '';
    return `${el.tagName.toLowerCase()}${classSuffix}`;
  }

  private rectSnapshot(rect: DOMRect | DOMRectReadOnly): Record<string, number> {
    return {
      top: rect.top,
      right: rect.right,
      bottom: rect.bottom,
      left: rect.left,
      width: rect.width,
      height: rect.height,
      x: rect.x,
      y: rect.y,
    };
  }
}
