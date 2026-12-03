const condition = /^(?:如果|假如|假设|只要|只有|除非|即使|虽然|之所以)/u;
const consequence = /(?:就|才|否则|那么|也会|也能|但|是因为|又怎么|又怎能|怎么能)/u;
const ownCorrection =
  /(?:^|[，,。；;！？!?]\s*)(?:(?:对不起|抱歉|不好意思|等等|不对)[，,、\s]*)?(?:(?:(?:刚才|刚刚|前面|之前|上面|上句|上句话|这里|方才|前一句)[，,\s]*)?(?:我(?:们)?(?:刚才|刚刚|前面|之前)?(?:的(?:表述|说法|数字))?)?(?:口误|说错(?:了|啦)?|说反了|说多了|说少了|收回(?:刚才|上一句|前面)|更正(?:一下|刚才|前面|为|[，,。])|纠正一下|改口|讲错了)|(?:准确(?:地|点)说|准确来说|更准确地说|不对[，,]\s*(?:是|应该|应为|实际)))/u;
const numericRepair =
  /(?:^|[。！？，,])\s*不是\s*([零〇两一二三四五六七八九十百千万亿\d.点]+[^，,。]{0,6})[，,]\s*(?:而?是|应该是)/u;
const selfRevision =
  /(?:^|[，,。；;！？!?])\s*(?:我(?:们)?(?:刚才|刚刚|前面|之前)?(?:说得不(?:对|准)|表述有误|的意思说反了|要(?:收回|更正)|改一下)|(?:更正|纠正)[，,：:]|(?:不[，,]\s*)?应更正为)/u;
export function isCorrection(text) {
  return ownCorrection.test(text) || selfRevision.test(text) || numericRepair.test(text);
}
export function startsQualification(text) {
  return isCorrection(text) || /^(?:等一下|不对|但是|但其实|不过|除非|前提是|我补充个条件)/u.test(text);
}
export function unfinished(text) {
  const stripped = text.trim().replace(/[，,。！？!?…]+$/u, '');
  const clause = stripped
    .split(/[。！？!?]/u)
    .at(-1)
    .trim();
  if (
    /^(?:一旦|只有当|当(?:你|我|他|她|发现|意识到|一个|一位))[^，,。！？!?]+$/u.test(clause) &&
    !/(?:就会|就能|就要|才能|才会|也会|也能|便可|便会|请先)/u.test(clause) &&
    !/[？?]$/u.test(text)
  )
    return true;
  const onlyCount =
    /^只有(?:这|那|其中)?[\d零〇两一二三四五六七八九十百千万亿]+(?:户|人|名|个|家|件|位|例|次|票|天|年|成|条|种|%|％)/u.test(
      clause,
    );
  return (
    /[，,、：:]$/u.test(text.trim()) ||
    /(?:[两\d一二三四五六七八九十]+个?(?:月|年|周|天)的|或者对|以及对|是因为|违背了?|取决于|要么|换句话说|也就是说|那么|但是|而是|前提是|之所以|代表着|在于|如果|除非|因为|所以)$/u.test(
      clause,
    ) ||
    (condition.test(clause) && !onlyCount && !consequence.test(clause) && !/[？?]$/u.test(text))
  );
}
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
