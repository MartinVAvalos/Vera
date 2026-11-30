import { TestBed } from '@angular/core/testing';
import { AppState } from './app.state';
import { BibleService } from '../services';
import { Module } from '../models';

const mod = (id: string): Module =>
  ({ id, name: id, module_type: 'Bible', lang: 'en', description: '', installed: true }) as Module;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('AppState history', () => {
  let state: AppState;
  let listBooksImpl: (moduleId: string) => Promise<Array<{ id: string; name: string; chapters: number }>>;
  let getChapterImpl: (moduleId: string, book: string, chapter: number) => Promise<{
    module_id: string;
    book: string;
    chapter: number;
    verses: Array<{ module_id: string; translation: string; book: string; chapter: number; verse: number; text: string }>;
  }>;

  beforeEach(() => {
    listBooksImpl = async () => ([
      { id: 'John', name: 'John', chapters: 21 },
      { id: 'Ps', name: 'Psalms', chapters: 150 },
    ]);
    getChapterImpl = async (moduleId: string, book: string, chapter: number) => ({
      module_id: moduleId,
      book,
      chapter,
      verses: [
        { module_id: moduleId, translation: moduleId, book, chapter, verse: 16, text: `${moduleId} verse` },
      ],
    });

    TestBed.configureTestingModule({
      providers: [{
        provide: BibleService,
        useValue: {
          listBooks: (moduleId: string) => listBooksImpl(moduleId),
          getChapter: (moduleId: string, book: string, chapter: number) => getChapterImpl(moduleId, book, chapter),
        },
      }],
    });
    state = TestBed.inject(AppState);
  });

  it('restores the module panel a history entry belongs to', () => {
    state.openModule(mod('KJV'), { book: 'Gen', chapter: 1, verse: 1 });
    const kjv = state.activePanelId()!;
    state.openModule(mod('DRC'), { book: 'Ps', chapter: 23, verse: 1 });
    const drc = state.activePanelId()!;
    expect(drc).not.toBe(kjv);

    const ref = state.goBack();
    expect(ref).toEqual({ book: 'Gen', chapter: 1, verse: 1 });
    expect(state.activePanelId()).toBe(kjv);
    // The DRC panel keeps its own reference.
    expect(state.openPanels().find(p => p.id === drc)!.ref.book).toBe('Ps');

    state.goForward();
    expect(state.activePanelId()).toBe(drc);
  });

  it('skips history entries whose panel was closed', () => {
    state.openModule(mod('KJV'), { book: 'Gen', chapter: 1, verse: 1 });
    const kjv = state.activePanelId()!;
    state.openModule(mod('DRC'), { book: 'Ps', chapter: 23, verse: 1 });
    const drc = state.activePanelId()!;
    state.navigateTo({ book: 'Ps', chapter: 24, verse: 1 });

    state.closePanel(kjv);
    expect(state.canGoBack()).toBe(true); // Ps 23 in DRC
    expect(state.goBack()).toEqual({ book: 'Ps', chapter: 23, verse: 1 });
    expect(state.activePanelId()).toBe(drc);
    expect(state.canGoBack()).toBe(false);
    expect(state.goBack()).toBeNull();
  });

  it('exposes the real, possibly sparse, verse numbers of the active chapter', () => {
    state.openModule(mod('KJV'), { book: 'Gen', chapter: 1, verse: 1 });
    const id = state.activePanelId()!;
    state.updatePanel(id, {
      chapter: {
        book: 'Gen', chapter: 1,
        verses: [1, 2, 4, 5].map(v => ({ verse: v })),
      } as never,
    });
    expect(state.activePanelVerseIds()).toEqual([1, 2, 4, 5]);
  });

  it('closeModulePanels closes all panels for a module and updates active panel', () => {
    // Open KJV and DRC
    state.openModule(mod('KJV'), { book: 'Gen', chapter: 1, verse: 1 });
    const kjvId = state.activePanelId()!;
    state.openModule(mod('DRC'), { book: 'Gen', chapter: 1, verse: 1 });
    const drcId = state.activePanelId()!;
    
    // Verify both are open
    expect(state.openPanels().length).toBe(2);
    expect(state.activePanelId()).toBe(drcId);

    // Close all KJV panels (while DRC is active)
    state.closeModulePanels('KJV');

    // Verify KJV is closed, DRC is still active
    expect(state.openPanels().length).toBe(1);
    expect(state.openPanels()[0].moduleId).toBe('DRC');
    expect(state.activePanelId()).toBe(drcId);
  });

  it('closeModulePanels switches to surviving panel if closing active module', () => {
    // Open KJV and DRC
    state.openModule(mod('KJV'), { book: 'Gen', chapter: 1, verse: 1 });
    const kjvId = state.activePanelId()!;
    state.openModule(mod('DRC'), { book: 'Gen', chapter: 1, verse: 1 });
    const drcId = state.activePanelId()!;

    // Switch back to KJV (make it active)
    state.activePanelId.set(kjvId);

    // Close KJV (which is active)
    state.closeModulePanels('KJV');

    // Verify DRC is now active
    expect(state.openPanels().length).toBe(1);
    expect(state.activePanelId()).toBe(drcId);
  });

  it('closeModulePanels clears active panel if closing the only open module', () => {
    state.openModule(mod('KJV'), { book: 'Gen', chapter: 1, verse: 1 });

    state.closeModulePanels('KJV');

    expect(state.openPanels().length).toBe(0);
    expect(state.activePanelId()).toBeNull();
  });

  it('closeModulePanels clears commentary if it was set to closed module', () => {
    state.openModule(mod('KJV'), { book: 'Gen', chapter: 1, verse: 1 });
    state.activeCommentaryModule.set('KJV');

    state.closeModulePanels('KJV');

    expect(state.activeCommentaryModule()).toBeNull();
  });

  it('closeModulePanels remaps history cursor when removing entry before cursor', () => {
    // Open modules and build history
    state.openModule(mod('KJV'), { book: 'Gen', chapter: 1, verse: 1 });
    state.navigateTo({ book: 'Gen', chapter: 2, verse: 1 });
    
    state.openModule(mod('DRC'), { book: 'John', chapter: 1, verse: 1 });
    state.navigateTo({ book: 'John', chapter: 2, verse: 1 });
    
    // History should have 4 entries: (KJV,Gen1:1), (KJV,Gen2:1), (DRC,John1:1), (DRC,John2:1)
    // Cursor at index 3 (last entry)
    expect(state['_historyPos']()).toBe(3);
    expect(state['_history']().length).toBe(4);
    
    // Close KJV (removes first 2 entries)
    state.closeModulePanels('KJV');
    
    // After removing 2 entries before cursor position 3:
    // Cursor should remap from 3 to 1 (3 - 2 = 1)
    expect(state['_history']().length).toBe(2);
    expect(state['_historyPos']()).toBe(1);
  });

  it('closeModulePanels remaps history cursor when removing entry at cursor', () => {
    // Open modules and build history
    state.openModule(mod('KJV'), { book: 'Gen', chapter: 1, verse: 1 });
    state.navigateTo({ book: 'Gen', chapter: 2, verse: 1 });
    
    state.openModule(mod('DRC'), { book: 'John', chapter: 1, verse: 1 });
    state.navigateTo({ book: 'John', chapter: 2, verse: 1 });
    
    // History: (KJV,Gen1:1), (KJV,Gen2:1), (DRC,John1:1), (DRC,John2:1)
    // Cursor at index 3
    expect(state['_historyPos']()).toBe(3);
    
    // Set cursor to point to a DRC entry (index 2)
    state['_historyPos'].set(2);
    
    // Close DRC (removes entries at index 2 and 3)
    state.closeModulePanels('DRC');
    
    // Cursor should remap to last remaining entry (index 1)
    expect(state['_history']().length).toBe(2);
    expect(state['_historyPos']()).toBe(1);
  });

  it('closeModulePanels remaps history cursor when removing entry after cursor', () => {
    // Open modules and build history
    state.openModule(mod('KJV'), { book: 'Gen', chapter: 1, verse: 1 });
    state.navigateTo({ book: 'Gen', chapter: 2, verse: 1 });
    
    state.openModule(mod('DRC'), { book: 'John', chapter: 1, verse: 1 });
    state.navigateTo({ book: 'John', chapter: 2, verse: 1 });
    
    // Set cursor to index 1 (KJV,Gen2:1)
    state['_historyPos'].set(1);
    expect(state['_historyPos']()).toBe(1);
    
    // Close DRC (removes entries at index 2 and 3)
    state.closeModulePanels('DRC');
    
    // Cursor should stay at index 1 (still points to same entry)
    expect(state['_history']().length).toBe(2);
    expect(state['_historyPos']()).toBe(1);
  });

  it('closeModulePanels syncs statusRef to surviving active panel after active module removed', () => {
    state.openModule(mod('KJV'), { book: 'John', chapter: 1, verse: 1 });
    const kjvId = state.activePanelId()!;

    state.openModule(mod('DRC'), { book: 'Gen', chapter: 3, verse: 1 });
    const drcId = state.activePanelId()!;
    state.updatePanel(drcId, { ref: { book: 'Gen', chapter: 3, verse: 1 } });

    // Make KJV active with its own statusRef
    state.activePanelId.set(kjvId);
    state.statusRef.set({ book: 'John', chapter: 1, verse: 1 });

    state.closeModulePanels('KJV');

    // DRC should be the new active panel
    expect(state.activePanelId()).toBe(drcId);
    // statusRef must follow the surviving panel's reference, not the removed one
    expect(state.statusRef()).toEqual({ book: 'Gen', chapter: 3, verse: 1 });
  });

  it('closeModulePanels sets statusRef to null when no panels remain', () => {
    state.openModule(mod('KJV'), { book: 'John', chapter: 1, verse: 1 });
    state.statusRef.set({ book: 'John', chapter: 1, verse: 1 });

    state.closeModulePanels('KJV');

    expect(state.openPanels().length).toBe(0);
    expect(state.statusRef()).toBeNull();
  });

  it('switches an in-place panel translation without adding tab or history entries', async () => {
    state.installedModules.set([
      mod('KJV'),
      mod('DRC'),
    ]);
    state.openModule(mod('KJV'), { book: 'John', chapter: 3, verse: 16 });
    const panelId = state.activePanelId()!;
    const tabCount = state.openPanels().length;
    const historyLength = state['_history']().length;

    expect(await state.switchPanelModule(panelId, mod('DRC'))).toBe(true);

    expect(state.openPanels().length).toBe(tabCount);
    expect(state.activePanelId()).toBe(panelId);
    expect(state.activePanel()!.moduleId).toBe('DRC');
    expect(state.activePanel()!.moduleName).toBe('DRC');
    expect(state.activePanel()!.ref).toEqual({ book: 'John', chapter: 3, verse: 16 });
    expect(state['_history']().length).toBe(historyLength);
  });

  it('keeps the current passage when a destination book or verse is unavailable', async () => {
    state.installedModules.set([mod('KJV'), mod('DRC')]);
    state.openModule(mod('KJV'), { book: 'Ps', chapter: 23, verse: 99 });
    const panelId = state.activePanelId()!;
    const original = state.activePanel()!;

    expect(await state.switchPanelModule(panelId, mod('DRC'))).toBe(false);

    expect(state.activePanel()!.moduleId).toBe(original.moduleId);
    expect(state.activePanel()!.ref).toEqual(original.ref);
    expect(state.switchError()).toContain('does not contain');
  });

  it('treats selecting the current translation as a no-op', async () => {
    state.installedModules.set([mod('KJV')]);
    state.openModule(mod('KJV'), { book: 'John', chapter: 3, verse: 16 });
    const panelId = state.activePanelId()!;
    const revision = state.navigationRevision();

    expect(await state.switchPanelModule(panelId, mod('KJV'))).toBe(true);
    expect(state.navigationRevision()).toBe(revision);
  });

  it('cancels a pending switch when explicit navigation occurs', async () => {
    const bookGate = deferred<Array<{ id: string; name: string; chapters: number }>>();
    const chapterGate = deferred<{
      module_id: string;
      book: string;
      chapter: number;
      verses: Array<{ module_id: string; translation: string; book: string; chapter: number; verse: number; text: string }>;
    }>();
    listBooksImpl = () => bookGate.promise;
    getChapterImpl = () => chapterGate.promise;

    state.installedModules.set([mod('KJV'), mod('DRC')]);
    state.openModule(mod('KJV'), { book: 'John', chapter: 3, verse: 16 });
    const panelId = state.activePanelId()!;

    const switchPromise = state.switchPanelModule(panelId, mod('DRC'));
    state.navigateTo({ book: 'John', chapter: 4, verse: 16 });
    bookGate.resolve([{ id: 'John', name: 'John', chapters: 21 }]);
    chapterGate.resolve({
      module_id: 'DRC',
      book: 'John',
      chapter: 3,
      verses: [{ module_id: 'DRC', translation: 'DRC', book: 'John', chapter: 3, verse: 16, text: 'drc' }],
    });

    expect(await switchPromise).toBe(false);
    expect(state.activePanel()!.moduleId).toBe('KJV');
    expect(state.activePanel()!.ref).toEqual({ book: 'John', chapter: 4, verse: 16 });
    expect(state.switchingPanelId()).toBeNull();
  });

  it('cancels obsolete pending switch when selecting current translation', async () => {
    const bookGate = deferred<Array<{ id: string; name: string; chapters: number }>>();
    listBooksImpl = () => bookGate.promise;
    state.installedModules.set([mod('KJV'), mod('DRC')]);
    state.openModule(mod('KJV'), { book: 'John', chapter: 3, verse: 16 });
    const panelId = state.activePanelId()!;

    const pending = state.switchPanelModule(panelId, mod('DRC'));
    expect(await state.switchPanelModule(panelId, mod('KJV'))).toBe(true);
    bookGate.resolve([{ id: 'John', name: 'John', chapters: 21 }]);
    expect(await pending).toBe(false);
    expect(state.activePanel()!.moduleId).toBe('KJV');
    expect(state.switchingPanelId()).toBeNull();
  });

  it('ignores stale module-id mismatches from chapter payloads', async () => {
    getChapterImpl = async () => ({
      module_id: 'OTHER',
      book: 'John',
      chapter: 3,
      verses: [{ module_id: 'OTHER', translation: 'OTHER', book: 'John', chapter: 3, verse: 16, text: 'bad' }],
    });
    state.installedModules.set([mod('KJV'), mod('DRC')]);
    state.openModule(mod('KJV'), { book: 'John', chapter: 3, verse: 16 });
    const panelId = state.activePanelId()!;

    expect(await state.switchPanelModule(panelId, mod('DRC'))).toBe(false);
    expect(state.activePanel()!.moduleId).toBe('KJV');
    expect(state.switchError()).toContain('different module');
  });
});

describe('AppState Word Study panels', () => {
  let state: AppState;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [{ provide: BibleService, useValue: {} }],
    });
    state = TestBed.inject(AppState);
  });

  it('opens a word study panel with selection', () => {
    const selection = {
      text: 'logos',
      startOffset: 0,
      endOffset: 5,
      verseId: 'John-1-1',
      book: 'John',
      chapter: 1,
      verse: 1,
    };
    state.openWordStudy(selection, 'KJV', 'King James Version');
    
    expect(state.wordStudyPanels().length).toBe(1);
    expect(state.activeWordStudyPanel()!.selection.text).toBe('logos');
    expect(state.activeWordStudyPanel()!.sourceModuleId).toBe('KJV');
  });

  it('allows multiple word study panels independently', () => {
    const sel1 = {
      text: 'logos',
      startOffset: 0,
      endOffset: 5,
      verseId: 'John-1-1',
      book: 'John',
      chapter: 1,
      verse: 1,
    };
    const sel2 = {
      text: 'theos',
      startOffset: 10,
      endOffset: 15,
      verseId: 'John-1-1',
      book: 'John',
      chapter: 1,
      verse: 1,
    };
    
    state.openWordStudy(sel1, 'KJV', 'King James Version');
    const id1 = state.activeWordStudyPanel()!.id;
    
    // Add minimal delay to ensure different timestamp
    return new Promise(resolve => {
      setTimeout(() => {
        state.openWordStudy(sel2, 'KJV', 'King James Version');
        const id2 = state.activeWordStudyPanel()!.id;
        
        expect(id1).not.toBe(id2);
        expect(state.wordStudyPanels().length).toBe(2);
        resolve(null);
      }, 1);
    });
  });

  it('closes word study panel correctly', () => {
    state.openWordStudy(
      {
        text: 'test',
        startOffset: 0,
        endOffset: 4,
        verseId: 'Gen-1-1',
        book: 'Gen',
        chapter: 1,
        verse: 1,
      },
      'KJV',
      'KJV'
    );
    const panelId = state.activeWordStudyPanel()!.id;
    
    state.closeWordStudyPanel(panelId);
    expect(state.wordStudyPanels().length).toBe(0);
    expect(state.activePanelId()).toBeNull();
  });

  it('updates word study panel correctly', () => {
    state.openWordStudy(
      {
        text: 'test',
        startOffset: 0,
        endOffset: 4,
        verseId: 'Gen-1-1',
        book: 'Gen',
        chapter: 1,
        verse: 1,
      },
      'KJV',
      'KJV'
    );
    const panelId = state.activeWordStudyPanel()!.id;
    
    state.updateWordStudyPanel(panelId, {
      loading: true,
      lemmas: [
        {
          strongsId: 'G3056',
          language: 'greek',
          lemma: 'λόγος',
          transliteration: 'logos',
          definition: 'word, speech',
        },
      ],
    });
    
    expect(state.activeWordStudyPanel()!.loading).toBe(true);
    expect(state.activeWordStudyPanel()!.lemmas.length).toBe(1);
    expect(state.activeWordStudyPanel()!.lemmas[0].strongsId).toBe('G3056');
  });

  it('preserves reader panels and word study panels together in allOpenPanels', () => {
    state.openModule(mod('KJV'), { book: 'John', chapter: 1, verse: 1 });
    state.openWordStudy(
      {
        text: 'test',
        startOffset: 0,
        endOffset: 4,
        verseId: 'John-1-1',
        book: 'John',
        chapter: 1,
        verse: 1,
      },
      'KJV',
      'KJV'
    );

    expect(state.allOpenPanels().length).toBe(2);
    expect(state.openPanels().length).toBe(1);
    expect(state.wordStudyPanels().length).toBe(1);
  });

  it('closes all panels when closePanel is called on any panel type', () => {
    state.openModule(mod('KJV'), { book: 'John', chapter: 1, verse: 1 });
    const readerId = state.activePanel()!.id;

    state.openWordStudy(
      {
        text: 'test',
        startOffset: 0,
        endOffset: 4,
        verseId: 'John-1-1',
        book: 'John',
        chapter: 1,
        verse: 1,
      },
      'KJV',
      'KJV'
    );
    const studyId = state.activeWordStudyPanel()!.id;

    state.closePanel(readerId);
    expect(state.openPanels().length).toBe(0);
    expect(state.wordStudyPanels().length).toBe(1);
    expect(state.activePanelId()).toBe(studyId);
  });
});
