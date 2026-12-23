import { fitLedText } from './led-fit.js';

const units = typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter('zh', { granularity: 'grapheme' }) : null;
function measure(line, size) {
  let em = 0;
  const parts = units ? units.segment(line) : line;
  for (const part of parts) {
    const segment = typeof part === 'string' ? part : part.segment;
    em += /^[a-z0-9 ]$/i.test(segment) ? 0.65 : 1;
  }
  return em * size;
}
export const layoutText = (text) =>
  typeof text === 'string' && text.length <= 640 ? fitLedText(text, measure) : null;

const digits = '零一二三四五六七八九';
export function decimal(token) {
  let total = 0,
    section = 0,
    digit = 0;
  const units = { 十: 10, 百: 100, 千: 1000, 万: 10000, 亿: 100000000 };
  token = token.replace(/两/gu, '二').replace(/〇/gu, '零');
  if (![...token].some((c) => units[c])) return [...token].map((c) => digits.indexOf(c)).join('');
  for (const c of token) {
    const unit = units[c];
    if (!unit) digit = digits.indexOf(c);
    else if (unit < 10000) {
      section += (digit || 1) * unit;
      digit = 0;
    } else {
      total += (section + digit || 1) * unit;
      section = digit = 0;
    }
  }
  return String(total + section + digit);
}

export const normalize = (value) =>
  value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/(?<=\d)\.(?=\d)/gu, '点')
    .replace(/(?<=\d),(?=\d{3}(?:\D|$))/gu, '')
    .replace(/百分之([零〇两一二三四五六七八九十百千万亿]+)/gu, (_, n) => decimal(n) + '百分比')
    .replace(/百分之(\d+(?:点\d+)?)/gu, '$1百分比')
    .replace(/(?<=\d)%/gu, '百分比')
    .replace(
      /[〇零一二两三四五六七八九十百千万亿]+(?=[多余]?(?:年|月|天|人|位|名|个|元|块|次|户|秒|岁|家|件|公里|%))/gu,
      decimal,
    )
    .replace(/[\s\p{P}\p{S}]/gu, '');

export function inspectQuote(row) {
  const text = row.lines.join('\n'),
    layout = layoutText(text);
  if (!layout || layout.lines.join('\n') !== text) throw Error('备稿断行不适合 LED');
  const anchor = normalize(row.match_anchor),
    context = normalize(row.source_context);
  if (!anchor || !context.includes(anchor)) throw Error('备稿缺少有效原话');
  return { text, layout, anchor, context };
}
