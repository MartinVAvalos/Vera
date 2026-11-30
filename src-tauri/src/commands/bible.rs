use tauri::State;
use serde::{Deserialize, Serialize};

use bible_core::{
    models::{BibleBook, BibleRef, Chapter, Verse},
    traits::BibleEngine,
};

use crate::state::AppState;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LemmaData {
    pub strongs_id: String,
    pub language: String, // "greek" or "hebrew"
    pub lemma: String,
    pub transliteration: String,
    pub definition: String,
}

#[tauri::command]
pub fn get_verse(
    state: State<'_, AppState>,
    module_id: String,
    book: String,
    chapter: u32,
    verse: u32,
) -> Result<Verse, String> {
    state
        .bible_engine
        .get_verse(
            &module_id,
            &BibleRef {
                book,
                chapter,
                verse,
            },
        )
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_chapter(
    state: State<'_, AppState>,
    module_id: String,
    book: String,
    chapter: u32,
) -> Result<Chapter, String> {
    state
        .bible_engine
        .get_chapter(&module_id, &book, chapter)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn list_books(state: State<'_, AppState>, module_id: String) -> Result<Vec<BibleBook>, String> {
    state
        .bible_engine
        .list_books(&module_id)
        .map_err(|e| e.to_string())
}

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
