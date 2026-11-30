import { Component, inject } from '@angular/core';
import { TestBed, ComponentFixture } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { vi } from 'vitest';
import { ReaderPanelComponent } from './reader-panel.component';
import { AppState, OpenPanel } from '../../core/state/app.state';
import { BibleService } from '../../core/services';
import { Chapter, Module } from '../../core/models';

interface Deferred {
  key: string;
  resolve: (c: Chapter) => void;
  reject: (e: unknown) => void;
}

class MockIntersectionObserver {
  static instances: MockIntersectionObserver[] = [];
  readonly root: Element | Document | null;
  readonly observed = new Set<Element>();
  constructor(public callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
    this.root = options?.root ?? null;
    MockIntersectionObserver.instances.push(this);
  }
  observe(target: Element): void { this.observed.add(target); }
  unobserve(target: Element): void { this.observed.delete(target); }
  disconnect(): void { this.observed.clear(); }
  takeRecords(): IntersectionObserverEntry[] { return []; }
  notify(target: Element, isIntersecting = true): void {
    this.callback([{
      target,
      isIntersecting,
      intersectionRatio: isIntersecting ? 1 : 0,
    } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
  }
}

@Component({
  standalone: true,
  imports: [ReaderPanelComponent],
  template: `
    @if (state.activePanel(); as panel) {
      <app-reader-panel [panel]="panel"></app-reader-panel>
    }
  `,
})
class ReaderHostComponent {
  readonly state = inject(AppState);
}

function moduleChapterOf(moduleId: string, book: string, chapter: number, text: string): Chapter {
  const verses = [
    { module_id: moduleId, translation: moduleId.toUpperCase(), book, chapter, verse: 1, text },
    { module_id: moduleId, translation: moduleId.toUpperCase(), book, chapter, verse: 2, text: text + ' two' },
  ];
  if (book === 'John' && chapter === 5) {
    verses.push({ module_id: moduleId, translation: moduleId.toUpperCase(), book, chapter, verse: 10, text: text + ' ten' });
  }
  return {
    module_id: moduleId,
    book,
    chapter,
    verses,
  } as unknown as Chapter;
}

function denseChapterOf(moduleId: string, book: string, chapter: number, count = 16): Chapter {
  return {
    module_id: moduleId,
    book,
    chapter,
    verses: Array.from({ length: count }, (_, index) => ({
      module_id: moduleId,
      translation: moduleId.toUpperCase(),
      book,
      chapter,
      verse: index + 1,
      text: `${book} ${chapter}:${index + 1}`,
    })),
  } as unknown as Chapter;
}

function panelOf(id: string, moduleId: string, book: string, chapter: number, extra: Partial<OpenPanel> = {}): OpenPanel {
  return {
    id,
    moduleId,
    moduleName: moduleId.toUpperCase(),
    ref: { book, chapter, verse: 1 },
    chapter: null,
    loading: false,
    ...extra,
  };
}

function rect(top: number, bottom: number): DOMRect {
  return {
    x: 0,
    y: top,
    left: 0,
    top,
    right: 100,
    bottom,
    width: 100,
    height: bottom - top,
    toJSON: () => ({}),
  } as DOMRect;
}

describe('ReaderPanelComponent regressions', () => {
  let state: AppState;
  let fixture: ComponentFixture<ReaderHostComponent>;
  let deferredCalls: Deferred[];
  let metadataFailures = 0;
  let originalIntersectionObserver: typeof IntersectionObserver | undefined;

  const text = () => (fixture.nativeElement as HTMLElement).textContent ?? '';
  const callKeys = () => deferredCalls.map(c => c.key);
  const currentPanel = () => state.activePanel()!;
  const readerEl = () => fixture.nativeElement.querySelector('.reader-panel') as HTMLElement;
  const chapterOrder = () => Array.from(
    (fixture.nativeElement as HTMLElement).querySelectorAll('[data-chapter]') as NodeListOf<HTMLElement>
  ).map(el => Number((el.dataset['chapter'] ?? '').split('|')[2]));
  const observer = () => MockIntersectionObserver.instances.at(-1)!;
  const sentinels = () => (fixture.nativeElement as HTMLElement)
    .querySelectorAll('.scroll-sentinel') as NodeListOf<HTMLElement>;

  async function sync(): Promise<void> {
    await new Promise(r => setTimeout(r));
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function navigate(book: string, chapter: number, verse = 1): Promise<void> {
    state.navigateTo({ book, chapter, verse });
    await sync();
  }

  function resolveChapter(key: string, chapter: Chapter): void {
    const found = [...deferredCalls].reverse().find(c => c.key === key);
    expect(found, `missing deferred ${key}`).toBeDefined();
    found?.resolve(chapter);
  }

  beforeEach(async () => {
    deferredCalls = [];
    metadataFailures = 0;
    MockIntersectionObserver.instances = [];
    originalIntersectionObserver = globalThis.IntersectionObserver;
    Object.defineProperty(globalThis, 'IntersectionObserver', {
      configurable: true,
      value: MockIntersectionObserver,
    });

    await TestBed.configureTestingModule({
      imports: [ReaderHostComponent],
      providers: [{
        provide: BibleService,
        useValue: {
          listBooks: () => {
            if (metadataFailures > 0) {
              metadataFailures -= 1;
              return Promise.reject(new Error('metadata failed'));
            }
            return Promise.resolve([
              { id: 'Gen', name: 'Genesis', chapters: 50 },
              { id: 'John', name: 'John', chapters: 21 },
              { id: 'Ps', name: 'Psalms', chapters: 150 },
              { id: 'Jude', name: 'Jude', chapters: 1 },
            ]);
          },
          getChapter: (moduleId: string, book: string, chapter: number) =>
            new Promise<Chapter>((resolve, reject) =>
              deferredCalls.push({ key: `${moduleId}|${book}|${chapter}`, resolve, reject })),
        },
      }],
    }).compileComponents();

    state = TestBed.inject(AppState);
    state.openPanels.set([panelOf('p1', 'kjv', 'Gen', 1)]);
    state.activePanelId.set('p1');
    state.explicitNavigation.set(null);
    state.navigationRevision.set(0);

    fixture = TestBed.createComponent(ReaderHostComponent);
    fixture.detectChanges();
    await sync();
    expect(fixture.debugElement.query(By.directive(ReaderPanelComponent))).toBeTruthy();
  });

  afterEach(() => {
    if (originalIntersectionObserver) {
      Object.defineProperty(globalThis, 'IntersectionObserver', {
        configurable: true,
        value: originalIntersectionObserver,
      });
    }
  });

  it('requests once on open and does not re-request on passive panel writes', async () => {
    expect(callKeys()).toEqual(['kjv|Gen|1']);
    resolveChapter('kjv|Gen|1', moduleChapterOf('kjv', 'Gen', 1, 'Genesis one'));
    await sync();
    state.updatePanel('p1', { loading: true, chapter: currentPanel().chapter });
    await sync();
    expect(callKeys()).toEqual(['kjv|Gen|1']);
  });

  it('keeps latest navigation when responses resolve out of order', async () => {
    await navigate('Gen', 2);
    resolveChapter('kjv|Gen|2', moduleChapterOf('kjv', 'Gen', 2, 'Genesis two'));
    await sync();
    resolveChapter('kjv|Gen|1', moduleChapterOf('kjv', 'Gen', 1, 'Genesis one'));
    await sync();
    expect(text()).toContain('Genesis two');
    expect(currentPanel().ref).toEqual({ book: 'Gen', chapter: 2, verse: 1 });
  });

  it('shares pending explicit retrieval and applies the latest explicit verse', async () => {
    await navigate('John', 5, 1);
    await navigate('John', 5, 10);
    expect(callKeys().filter(k => k === 'kjv|John|5')).toHaveLength(1);
    resolveChapter('kjv|John|5', moduleChapterOf('kjv', 'John', 5, 'John five'));
    await sync();
    expect(currentPanel().ref).toEqual({ book: 'John', chapter: 5, verse: 10 });
  });

  it('does not reuse stale same-book A-B-A retrieval', async () => {
    await navigate('John', 5, 1);
    await navigate('John', 6, 1);
    await navigate('John', 5, 1);
    resolveChapter('kjv|John|6', moduleChapterOf('kjv', 'John', 6, 'Stale six'));
    await sync();
    resolveChapter('kjv|John|5', moduleChapterOf('kjv', 'John', 5, 'Fresh five'));
    await sync();
    expect(text()).toContain('Fresh five');
    expect(text()).not.toContain('Stale six');
  });

  it('loads and appends adjacent chapters with deduplicated bottom notifications', async () => {
    await navigate('John', 1, 1);
    resolveChapter('kjv|John|1', moduleChapterOf('kjv', 'John', 1, 'John one'));
    await sync();

    observer().notify(sentinels()[1]);
    observer().notify(sentinels()[1]);
    await sync();
    expect(callKeys().filter(k => k === 'kjv|John|2')).toHaveLength(1);

    resolveChapter('kjv|John|2', moduleChapterOf('kjv', 'John', 2, 'John two'));
    await sync();
    expect(text()).toContain('John one');
    expect(text()).toContain('John two');
    expect(chapterOrder()).toEqual([1, 2]);

    observer().notify(sentinels()[1]);
    await sync();
    resolveChapter('kjv|John|3', moduleChapterOf('kjv', 'John', 3, 'John three'));
    await sync();
    expect(chapterOrder()).toEqual([1, 2, 3]);
  });

  it('prepends adjacent chapters and preserves the captured anchor after deferred render', async () => {
    await navigate('John', 5, 1);
    resolveChapter('kjv|John|5', moduleChapterOf('kjv', 'John', 5, 'John five'));
    await sync();

    const container = readerEl();
    const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this === container) return rect(100, 500);
      const verseId = this.getAttribute('data-verse-id');
      if (verseId === 'kjv|John|5|1') {
        const hasJohn4 = !!container.querySelector('[data-chapter="kjv|John|4"]');
        return hasJohn4 ? rect(220, 240) : rect(140, 160);
      }
      if (this.classList.contains('scroll-sentinel')) {
        return rect(90, 110);
      }
      return rect(0, 0);
    });
    Object.defineProperty(container, 'clientHeight', { configurable: true, value: 400 });
    container.scrollTop = 10;

    observer().notify(sentinels()[0]);
    await sync();
    resolveChapter('kjv|John|4', moduleChapterOf('kjv', 'John', 4, 'John four'));
    await sync();

    expect(text()).toContain('John four');
    expect(text()).toContain('John five');
    expect(chapterOrder()).toEqual([4, 5]);
    expect(container.scrollTop).toBe(90);
    rectSpy.mockRestore();
  });

  it('enforces top and bottom boundaries including a single-chapter book', async () => {
    await navigate('John', 1, 1);
    resolveChapter('kjv|John|1', moduleChapterOf('kjv', 'John', 1, 'John one'));
    await sync();
    observer().notify(sentinels()[0]);
    await sync();
    expect(callKeys().includes('kjv|John|0')).toBe(false);

    await navigate('John', 21, 1);
    resolveChapter('kjv|John|21', moduleChapterOf('kjv', 'John', 21, 'John twenty-one'));
    await sync();
    observer().notify(sentinels()[1]);
    await sync();
    expect(callKeys().includes('kjv|John|22')).toBe(false);

    await navigate('Jude', 1, 1);
    resolveChapter('kjv|Jude|1', moduleChapterOf('kjv', 'Jude', 1, 'Jude one'));
    await sync();
    observer().notify(sentinels()[0]);
    observer().notify(sentinels()[1]);
    await sync();
    expect(callKeys().includes('kjv|Jude|0')).toBe(false);
    expect(callKeys().includes('kjv|Jude|2')).toBe(false);
  });

  it('uses the reader scroll container as IntersectionObserver root', async () => {
    const root = observer().root as Element;
    expect(root).toBe(readerEl());
  });

  it('keeps translation panels isolated and can return to an existing tab', async () => {
    await navigate('John', 5, 1);
    resolveChapter('kjv|John|5', moduleChapterOf('kjv', 'John', 5, 'KJV five'));
    await sync();
    expect(text()).toContain('KJV five');

    const p1 = currentPanel();
    const p2 = panelOf('p2', 'drc', 'John', 5);
    state.openPanels.set([p1, p2]);
    state.activePanelId.set('p2');
    await sync();

    resolveChapter('drc|John|5', moduleChapterOf('drc', 'John', 5, 'DRC five'));
    await sync();
    expect(text()).toContain('DRC five');
    expect(text()).not.toContain('KJV five');

    state.activePanelId.set('p1');
    await sync();
    expect(text()).toContain('KJV five');
    expect(text()).not.toContain('DRC five');
  });

  it('ignores obsolete adjacent completion after explicit navigation resets the window', async () => {
    await navigate('John', 5, 1);
    resolveChapter('kjv|John|5', moduleChapterOf('kjv', 'John', 5, 'John five'));
    await sync();

    observer().notify(sentinels()[1]);
    await sync();
    expect(callKeys()).toContain('kjv|John|6');

    await navigate('John', 1, 1);
    resolveChapter('kjv|John|1', moduleChapterOf('kjv', 'John', 1, 'John one'));
    await sync();

    resolveChapter('kjv|John|6', moduleChapterOf('kjv', 'John', 6, 'Stale six'));
    await sync();

    expect(text()).toContain('John one');
    expect(text()).not.toContain('Stale six');
    expect(chapterOrder()).toEqual([1]);
  });

  it('shows recoverable metadata directional error and retries through the same pipeline', async () => {
    await navigate('Gen', 10, 1);
    resolveChapter('kjv|Gen|10', moduleChapterOf('kjv', 'Gen', 10, 'Gen ten'));
    await sync();

    metadataFailures = 1;
    observer().notify(sentinels()[0]);
    await sync();
    expect(text()).toContain('Unable to read chapter boundaries');
    const callsBeforeRetry = callKeys().filter(k => k === 'kjv|Gen|9').length;
    observer().notify(sentinels()[0]);
    await sync();
    expect(callKeys().filter(k => k === 'kjv|Gen|9').length).toBe(callsBeforeRetry);

    const retry = fixture.nativeElement.querySelector('.adjacent-error-top button') as HTMLButtonElement;
    retry.click();
    await sync();
    resolveChapter('kjv|Gen|9', moduleChapterOf('kjv', 'Gen', 9, 'Gen nine'));
    await sync();
    expect(text()).not.toContain('Unable to read chapter boundaries');
    expect(text()).toContain('Gen nine');
  });

  it('preserves scripture on adjacent failure and clears only the retried direction', async () => {
    await navigate('John', 1, 1);
    resolveChapter('kjv|John|1', moduleChapterOf('kjv', 'John', 1, 'John one'));
    await sync();

    observer().notify(sentinels()[1]);
    await sync();
    const second = deferredCalls.find(c => c.key === 'kjv|John|2');
    second?.reject(new Error('bottom failed'));
    await sync();
    expect(text()).toContain('John one');
    expect(text()).toContain('Could not load the next chapter: bottom failed');

    observer().notify(sentinels()[1]);
    await sync();
    expect(callKeys().filter(k => k === 'kjv|John|2')).toHaveLength(1);

    const retry = fixture.nativeElement.querySelector('.adjacent-error-bottom button') as HTMLButtonElement;
    retry.click();
    await sync();
    expect(callKeys().filter(k => k === 'kjv|John|2')).toHaveLength(2);
    resolveChapter('kjv|John|2', moduleChapterOf('kjv', 'John', 2, 'John two'));
    await sync();
    expect(text()).toContain('John two');
    expect(text()).not.toContain('Could not load the next chapter');
  });

  it('keeps deliberate verse selection independent from passive chapter visibility changes', async () => {
    const originalRaf = globalThis.requestAnimationFrame;
    Object.defineProperty(globalThis, 'requestAnimationFrame', {
      configurable: true,
      value: (cb: FrameRequestCallback) => {
        cb(0);
        return 1;
      },
    });

    await navigate('John', 1, 1);
    resolveChapter('kjv|John|1', moduleChapterOf('kjv', 'John', 1, 'John one'));
    await sync();
    observer().notify(sentinels()[1]);
    await sync();
    resolveChapter('kjv|John|2', moduleChapterOf('kjv', 'John', 2, 'John two'));
    await sync();

    const deliberate = fixture.nativeElement.querySelector('[data-verse-id="kjv|John|1|1"]') as HTMLElement;
    deliberate.click();
    await sync();

    const container = readerEl();
    const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this === container) return rect(100, 500);
      if (this.getAttribute('data-chapter') === 'kjv|John|1') return rect(20, 80);
      if (this.getAttribute('data-chapter') === 'kjv|John|2') return rect(120, 240);
      if (this.getAttribute('data-verse-id') === 'kjv|John|2|1') return rect(130, 150);
      return rect(0, 0);
    });
    Object.defineProperty(container, 'clientHeight', { configurable: true, value: 400 });

    container.dispatchEvent(new Event('scroll'));
    await sync();
    const selected = fixture.nativeElement.querySelector('.selected') as HTMLElement;
    expect(selected.getAttribute('data-verse-id')).toBe('kjv|John|1|1');

    rectSpy.mockRestore();
    Object.defineProperty(globalThis, 'requestAnimationFrame', {
      configurable: true,
      value: originalRaf,
    });
  });

  it('keeps explicit 5:1 after a programmatic scroll event', async () => {
    await navigate('John', 5, 1);
    resolveChapter('kjv|John|5', denseChapterOf('kjv', 'John', 5));
    await sync();

    const container = readerEl();
    const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this === container) return rect(100, 500);
      if (this.getAttribute('data-chapter') === 'kjv|John|5') return rect(112, 760);
      const verse = Number(this.getAttribute('data-verse'));
      if (!Number.isNaN(verse) && verse > 0) {
        const top = 112 + (verse * 28);
        return rect(top, top + 20);
      }
      return rect(0, 0);
    });
    Object.defineProperty(container, 'clientHeight', { configurable: true, value: 400 });
    container.dispatchEvent(new Event('scroll'));
    await sync();

    expect(currentPanel().ref).toEqual({ book: 'John', chapter: 5, verse: 1 });
    rectSpy.mockRestore();
  });

  it('keeps chapter selection anchored to verse 1 after rendering settles', async () => {
    await navigate('John', 8, 1);
    resolveChapter('kjv|John|8', denseChapterOf('kjv', 'John', 8));
    await sync();

    const container = readerEl();
    container.dispatchEvent(new Event('scroll'));
    await sync();

    expect(currentPanel().ref).toEqual({ book: 'John', chapter: 8, verse: 1 });
  });

  it('keeps explicit verse selection after rendering settles', async () => {
    await navigate('John', 8, 7);
    resolveChapter('kjv|John|8', denseChapterOf('kjv', 'John', 8));
    await sync();

    const container = readerEl();
    container.dispatchEvent(new Event('scroll'));
    await sync();

    expect(currentPanel().ref).toEqual({ book: 'John', chapter: 8, verse: 7 });
  });

  it('preserves verse while switching KJV and DRC repeatedly', async () => {
    state.installedModules.set([
      { id: 'kjv', name: 'KJV', module_type: 'Bible', lang: 'en', description: '', installed: true } as Module,
      { id: 'drc', name: 'Challoner Revision', module_type: 'Bible', lang: 'en', description: '', installed: true } as Module,
    ]);

    await navigate('John', 8, 7);
    resolveChapter('kjv|John|8', denseChapterOf('kjv', 'John', 8));
    await sync();

    for (let i = 0; i < 5; i++) {
      const destination = i % 2 === 0 ? 'drc' : 'kjv';
      const name = destination === 'drc' ? 'Challoner Revision' : 'KJV';
      const switched = state.switchPanelModule('p1', {
        id: destination, name, module_type: 'Bible', lang: 'en', description: '', installed: true,
      } as Module);
      await sync();
      resolveChapter(`${destination}|John|8`, denseChapterOf(destination, 'John', 8));
      expect(await switched).toBe(true);
      await sync();
      readerEl().dispatchEvent(new Event('scroll'));
      await sync();
      expect(currentPanel().moduleId).toBe(destination);
      expect(currentPanel().ref).toEqual({ book: 'John', chapter: 8, verse: 7 });
    }
  });
});
