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
