import { layout } from './layout.js';
import { retainsFacts } from './draft-fit.js';
import { unfinished } from './speech-cues.js';
export { layout } from './layout.js';

export async function propose(adapter, source, speaker) {
  if (typeof adapter.extractQuote === 'function') {
    const deadline = AbortSignal.timeout(5000);
    let abort;
    const expired = new Promise((_, reject) => {
      abort = () => reject(Error('模型等待超时'));
      deadline.addEventListener('abort', abort, { once: true });
    });
    try {
      const suggestion = await Promise.race([
        adapter.extractQuote({ text: source, speaker, signal: deadline }),
        expired,
      ]);
      if (suggestion === null) return [];
      if (
        typeof suggestion?.quote === 'string' &&
        typeof suggestion.evidence === 'string' &&
        suggestion.evidence.trim() &&
        source.includes(suggestion.evidence) &&
        retainsFacts(suggestion.evidence, suggestion.quote) &&
        !unfinished(suggestion.quote) &&
        layout(suggestion.quote)
      ) {
        return [{ text: suggestion.quote.trim(), source: suggestion.evidence, method: '模型建议' }];
      }
    } catch {
      /* A complete verbatim sentence can still be offered to the operator. */
    } finally {
      deadline.removeEventListener('abort', abort);
    }
  }
  return [...new Set(source.match(/[^。！？!?\n]+(?:[。！？!?]+|$)/gu) || [])]
    .map((text) => text.trim())
    .filter((text) => [...text].length >= 4 && !unfinished(text) && layout(text))
    .slice(0, 3)
    .map((text) => ({ text, source: text, method: '原文摘录' }));
}
