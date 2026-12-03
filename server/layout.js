import { fitLedText } from '../public/led-fit.js';

const units = new Intl.Segmenter('zh', { granularity: 'grapheme' });
function measure(line, size) {
  let em = 0;
  for (const { segment } of units.segment(line)) em += /^[a-z0-9 ]$/i.test(segment) ? 0.65 : 1;
  return em * size;
}
export const layout = (text) =>
  typeof text === 'string' && text.length <= 640 ? fitLedText(text, measure) : null;
