import {
  Component, inject, signal, computed, effect, untracked,
  HostListener, ElementRef, ViewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AppState } from '../../../core/state/app.state';
import { BibleService } from '../../../core/services';
import { BibleBook, BibleRef, Module } from '../../../core/models';

@Component({
  selector: 'app-book-nav',
  imports: [FormsModule],
  templateUrl: './book-nav.component.html',
  styleUrl: './book-nav.component.scss',
})
export class BookNavComponent {
  protected readonly state    = inject(AppState);
  private  readonly bibleService = inject(BibleService);
  private readonly elementRef = inject(ElementRef);

  @ViewChild('translationTrigger') private translationTrigger?: ElementRef<HTMLButtonElement>;
  @ViewChild('translationMenu') private translationMenu?: ElementRef<HTMLDivElement>;

  protected readonly books       = signal<BibleBook[]>([]);
  protected readonly loadError   = signal<string | null>(null);

  // Signals (not plain fields): the app is zoneless, so only signal writes refresh the view.
  protected readonly selectedBook    = signal('');
  protected readonly selectedChapter = signal(1);
  protected readonly selectedVerse   = signal(1);
  protected readonly translationOpen = signal(false);
  protected readonly focusedTranslationId = signal<string | null>(null);

  protected readonly translations = computed(() =>
    this.state.installedModules().filter(m =>
      m.module_type === 'Bible' && m.installed
    )
  );

  protected readonly currentTranslation = computed(() => {
    const panel = this.state.activePanel();
    return this.translations().find(m => m.id === panel?.moduleId) ?? null;
  });

  protected readonly currentBook = computed(() =>
    this.books().find(b => b.id === this.selectedBook()) ?? null
  );
  protected readonly chapterNums = computed(() => {
    const book = this.currentBook();
    return book ? range(1, book.chapters) : [this.selectedChapter()];
  });
  /** Real verse numbers of the loaded chapter; falls back to the selected verse until it loads. */
  protected readonly verseNums = computed(() => {
    const ids = this.state.activePanelVerseIds();
    return ids.length ? ids : [this.selectedVerse()];
  });

  private lastModuleId = '';
  private booksLoadGeneration = 0;

  constructor() {
    // Sync selectors when the active panel ref changes externally (e.g. history nav)
    effect(() => {
      const panel = this.state.activePanel();
      if (!panel) return;

      untracked(() => {
        if (panel.moduleId !== this.lastModuleId) {
          this.lastModuleId = panel.moduleId;
          this.books.set([]);
          this.loadBooks(panel.moduleId);
        }
        this.syncFromRef(panel.ref);
      });
    });
  }

  private async loadBooks(moduleId: string): Promise<void> {
    const generation = ++this.booksLoadGeneration;
    try {
      const loaded = await this.bibleService.listBooks(moduleId);
      // Ignore a response for a module that is no longer active.
      if (moduleId !== this.lastModuleId || generation !== this.booksLoadGeneration) return;
      this.loadError.set(null);
      this.books.set(loaded);
    } catch (e) {
      if (moduleId !== this.lastModuleId || generation !== this.booksLoadGeneration) return;
      // No invented book list: show the failure instead of offering books that may not exist.
      this.books.set([]);
      this.loadError.set(e instanceof Error ? e.message : String(e));
    }
  }

  private syncFromRef(ref: BibleRef): void {
    this.selectedBook.set(ref.book);
    this.selectedChapter.set(ref.chapter);
    this.selectedVerse.set(ref.verse || 1);
  }

  protected onBookChange(book: string): void {
    this.selectedBook.set(book);
    this.selectedChapter.set(1);
    this.selectedVerse.set(1);
    this.navigate();
  }

  protected onChapterChange(chapter: number): void {
    this.selectedChapter.set(chapter);
    this.selectedVerse.set(1);
    this.navigate();
  }

  protected onVerseChange(verse: number): void {
    this.selectedVerse.set(verse);
    this.navigate();
  }

  protected prevChapter(): void {
    if (this.selectedChapter() > 1) this.onChapterChange(this.selectedChapter() - 1);
  }

  protected nextChapter(): void {
    const max = this.currentBook()?.chapters ?? 1;
    if (this.selectedChapter() < max) this.onChapterChange(this.selectedChapter() + 1);
  }

  protected toggleTranslations(): void {
    if (this.translationOpen()) {
      this.closeTranslations(true);
      return;
    }
    this.translationOpen.set(true);
    const current = this.currentTranslation();
    this.focusedTranslationId.set(current?.id ?? this.translations()[0]?.id ?? null);
    queueMicrotask(() => this.focusTranslation(this.focusedTranslationId()));
  }

  protected async selectTranslation(module: Module): Promise<void> {
    const panelId = this.state.activePanelId();
    if (!panelId) return;
    const switched = await this.state.switchPanelModule(panelId, module);
    if (switched) this.closeTranslations(true);
  }

  protected translationButtonId(module: Module): string {
    return `translation-option-${module.id}`;
  }

  protected translationAbbreviation(module: Module): string {
    const words = module.name.trim().split(/\s+/);
    if (words.length > 1) return words.map(w => w[0]).join('').slice(0, 3).toUpperCase();
    return module.name.replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase();
  }

  protected onTranslationKeydown(event: KeyboardEvent, module: Module): void {
    const list = this.translations();
    const index = list.findIndex(m => m.id === module.id);
    let nextIndex: number | null = null;

    if (event.key === 'ArrowDown') nextIndex = (index + 1) % list.length;
    if (event.key === 'ArrowUp') nextIndex = (index - 1 + list.length) % list.length;
    if (event.key === 'Home') nextIndex = 0;
    if (event.key === 'End') nextIndex = list.length - 1;

    if (nextIndex !== null) {
      event.preventDefault();
      const next = list[nextIndex];
      this.focusedTranslationId.set(next.id);
      queueMicrotask(() => this.focusTranslation(next.id));
    }
  }

  @HostListener('document:keydown.escape')
  protected onEscape(): void {
    if (this.translationOpen()) this.closeTranslations(true);
  }

  @HostListener('document:mousedown', ['$event'])
  protected onDocumentMouseDown(event: MouseEvent): void {
    if (!this.translationOpen()) return;
    const target = event.target as Node;
    if (!this.elementRef.nativeElement.contains(target)) this.closeTranslations(false);
  }

  protected closeTranslations(restoreFocus: boolean): void {
    this.translationOpen.set(false);
    if (restoreFocus) {
      queueMicrotask(() => this.translationTrigger?.nativeElement.focus());
    }
  }

  private focusTranslation(moduleId: string | null): void {
    if (!moduleId || !this.translationMenu) return;
    const button = Array.from(
      this.translationMenu.nativeElement.querySelectorAll<HTMLButtonElement>('button[data-module-id]')
    ).find(el => el.dataset['moduleId'] === moduleId);
    button?.focus();
  }

  protected goBack():    void { const r = this.state.goBack();    if (r) this.syncFromRef(r); }
  protected goForward(): void { const r = this.state.goForward(); if (r) this.syncFromRef(r); }

  private navigate(): void {
    this.state.navigateTo({
      book: this.selectedBook(), chapter: this.selectedChapter(), verse: this.selectedVerse(),
    });
  }
}

function range(from: number, to: number): number[] {
  const arr: number[] = [];
  for (let i = from; i <= to; i++) arr.push(i);
  return arr;
}
