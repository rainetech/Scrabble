// Word list: ENABLE (public domain, about 173,000 words) plus a short list of newer words.
let words = null;
let loading = null;

export function loadDictionary() {
  if (words) return Promise.resolve(words);
  if (!loading) {
    loading = Promise.all(
      ['words/enable.txt', 'words/extra.txt'].map((url) =>
        fetch(url).then((r) => {
          if (!r.ok) throw new Error(`Could not load ${url}`);
          return r.text();
        }),
      ),
    ).then((texts) => {
      const set = new Set();
      for (const t of texts) {
        for (const line of t.split('\n')) {
          const w = line.trim().toLowerCase();
          if (w) set.add(w);
        }
      }
      words = set;
      return set;
    }).catch((err) => {
      loading = null;
      throw err;
    });
  }
  return loading;
}

export const dictionaryReady = () => !!words;

export function isWord(w) {
  return !!words && words.has(w.toLowerCase());
}

/** Definitions from the free dictionaryapi.dev service, for words already on the board. */
export async function define(word) {
  const res = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word.toLowerCase())}`);
  if (!res.ok) return null;
  const data = await res.json();
  const out = [];
  for (const entry of data) {
    for (const m of entry.meanings || []) {
      for (const d of (m.definitions || []).slice(0, 2)) {
        out.push({ part: m.partOfSpeech, text: d.definition });
        if (out.length >= 4) return out;
      }
    }
  }
  return out;
}
