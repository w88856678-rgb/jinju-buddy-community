import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { layout as candidateLayout } from './layout.js';
import { decimal, isCorrection, startsQualification } from './speech-cues.js';
const reported =
  /(?:他|她|他们|对方|有人|[\p{Script=Han}]{2,6}(?:老师|学长))可能(?:会)?(?:说|问)|(?:假如|假设|如果)(?:换作|我是|我扮演)|(?:转述|引用|模仿)(?:一下)?(?:他|她|对方|前面|一位)|(?:按照|转述)(?:对方|他人)的(?:说法|看法)/u;

const reject = () => {
  throw Object.assign(new Error('环节或原话已更新，请按最新候选发送。'), { status: 409 });
};
const normalize = (value) =>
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
const grams = (text) =>
  new Set(Array.from({ length: Math.max(0, text.length - 1) }, (_, i) => text.slice(i, i + 2)));
function coverage(pattern, spoken) {
  if (!pattern.length) return 0;
  if (spoken.includes(pattern)) return 1;
  if (pattern.length < 3) return 0;
  let last = -1,
    hits = 0;
  for (let i = 0; i < pattern.length - 1; i++) {
    const at = spoken.indexOf(pattern.slice(i, i + 2), last + 1);
    if (at < 0) continue;
    last = at;
    hits++;
  }
  return hits / (pattern.length - 1);
}
const quantities = (text) =>
  Array.from(
    text.matchAll(
      /\d+(?:点\d+)?(?:多|余|来)?(?:个百分点|百分比|公里|小时|分钟|个|人|名|位|元|年|倍|天|岁|次|件|户|秒|万|亿)?/gu,
    ),
    (m) => m[0],
  );
function containsNumbers(spoken, expected) {
  let offset = 0;
  for (const n of expected) {
    const re = new RegExp('(?<![\\d点])' + n + '(?![\\d点])', 'gu');
    re.lastIndex = offset;
    if (!re.exec(spoken)) return false;
    offset = re.lastIndex;
  }
  return true;
}
const negatives = /(?:并没有|并不是|并非|没有|并不|不再|不会|不能|不必|不是|没|不|无)([\p{Script=Han}]{2,4})/gu;
function opposite(a, b) {
  for (const m of a.matchAll(negatives)) {
    const stem = m[1].slice(0, 2);
    if (!b.includes(stem)) continue;
    const prefix = m[0].slice(0, -m[1].length);
    if (!b.includes(prefix + stem) && !['不', '没', '非', '无'].some((n) => b.includes(n + stem))) return true;
  }
  return false;
}
// A speaker can revise a quantity without saying “口误”. Compare adjacent evidence on
// the same subject and require the same unit, so a new topic or a second metric survives.
function contradicts(earlier, now) {
  const before = normalize(earlier),
    after = normalize(now);
  const shared = [...grams(after)].filter((pair) => before.includes(pair)).length;
  if (shared < 3) return false;
  if (opposite(after, before) || opposite(before, after)) return true;
  const units = (value) => value.replace(/^[\d点]+(?:多|余|来)?/u, '');
  const old = quantities(before),
    fresh = quantities(after);
  return old.some(
    (n) =>
      units(n) &&
      !fresh.includes(n) &&
      fresh.some((v) => units(n) === units(v)) &&
      (/(?:其实|实际上?|准确|应当是|应该是|最终是)/u.test(after) ||
        coverage(before.replace(/[\d点]+/gu, ''), after.replace(/[\d点]+/gu, '')) >= 0.72),
  );
}
function compile(row) {
  const text = row.lines.join('\n'),
    layout = candidateLayout(text);
  if (!layout || layout.lines.join('\n') !== text) throw Error('备稿断行不适合 LED');
  const anchor = normalize(row.match_anchor),
    context = normalize(row.source_context);
  if (!anchor || !context.includes(anchor)) throw Error('备稿缺少有效原话');
  const pieces = row.source_context
    .split(/[，,。；;？！!?：:\n]/u)
    .map(normalize)
    .filter((s) => s.length >= 3);
  const passages = [...pieces, anchor, ...pieces.slice(1).map((s, i) => pieces[i] + s)];
  const lines = row.lines.map(normalize);
  const evidence = lines.map((line) => {
    const terms = grams(line);
    const hits = (s) => [...terms].filter((g) => s.includes(g)).length;
    return (
      passages
        .map((s) => ({ s, n: hits(s) }))
        .filter((p) => p.n >= 2)
        .sort((a, b) => b.n - a.n || a.s.length - b.s.length)[0]?.s || ''
    );
  });
  const numbers = [...new Set(quantities(normalize(text)))];
  if (numbers.every((n) => context.includes(n))) numbers.sort((a, b) => context.indexOf(a) - context.indexOf(b));
  return {
    id: row.id,
    group: String(row.segment_order),
    speaker: row.speaker,
    segment: row.segment,
    order: row.order,
    priority: row.priority,
    text,
    anchor,
    context,
    lines,
    evidence,
    numbers,
    excerpt: row.source_context,
    layout,
  };
}
function grade(card, spoken, newest) {
  const anchor = coverage(card.anchor, spoken);
  const direct = card.lines.map((line) => coverage(line, spoken));
  const nearby = card.lines.map((line, i) =>
    Math.max(direct[i], card.evidence[i] ? coverage(card.evidence[i], spoken) : 0),
  );
  const exact = Math.min(...direct);
  const anchored = anchor >= 0.72 && Math.min(...nearby) >= 0.6;
  // Each line needs its own audible evidence. In particular, a generic anchor may precede the actual point.
  const hints = Math.max(coverage(newest, card.anchor), coverage(card.anchor, newest));
  const contributed = [card.anchor, ...card.lines, ...card.evidence.filter(Boolean)].some((line) =>
    [...grams(newest)].some((g) => line.includes(g)),
  );
  if (
    !contributed ||
    newest.length < 2 ||
    (anchor < 0.32 && exact < 0.45 && !(newest.length >= 5 && hints >= 0.8))
  )
    return null;
  const tailOk = card.lines.every((line, i) =>
    [line, card.evidence[i]].some(
      (s) =>
        s &&
        (spoken.includes(s.slice(-Math.min(4, s.length))) ||
          (coverage(s, spoken) >= 0.88 && spoken.includes(s.slice(-2)))),
    ),
  );
  const hasQuantities = containsNumbers(spoken, card.numbers);
  const source = card.context + card.lines.join('');
  const changed =
    opposite(newest, source) ||
    opposite(card.anchor, spoken) ||
    [...spoken.matchAll(/仅限|除非|前提是|只有当|也许|可能|如果|假如|不代表|不同意|不赞成/gu)].some(
      (m) => !source.includes(m[0]),
    );
  if (changed) return null;
  const ready = (exact >= 0.85 || anchored) && tailOk && hasQuantities;
  if (!ready && (newest.length < 5 || Math.max(anchor, exact, hints) < 0.55)) return null;
  return { ready, score: Math.max(exact, (anchor * 2 + Math.min(...nearby)) / 3) };
}

export function loadPrepared(file) {
  if (!file) return [];
  return readFileSync(file, 'utf8')
    .trim()
    .split(/\r?\n/u)
    .filter(Boolean)
    .map((s) => JSON.parse(s));
}
export class PreparedDesk {
  constructor(rows, savedRoute, notify) {
    this.cards = rows.map(compile);
    const groups = new Map();
    for (const c of this.cards) {
      if (!groups.has(c.group))
        groups.set(c.group, { id: c.group, label: c.speaker + ' · ' + c.segment, count: 0, mode: 'speech' });
      groups.get(c.group).count++;
    }
    this.routes = [{ id: 'live', label: '临场发言', mode: null }, ...groups.values()];
    this.route = this.routes.find((r) => r.id === savedRoute) || this.routes[0];
    this.notify = notify;
    this.epoch = randomUUID();
    this.seq = 0;
    this.states = new Map();
    this.rows = new Map();
  }
  switch(routeId, epoch, confirmVoice = false) {
    if (epoch !== this.epoch) reject();
    const route = this.routes.find((r) => r.id === routeId);
    if (!route) throw Object.assign(Error('找不到这个环节'), { status: 400 });
    if (route !== this.route || (confirmVoice && this.voiceChanged())) {
      this.route = route;
      this.epoch = randomUUID();
      this.states.clear();
      this.rows.clear();
      this.lastSpeaker = null;
      this.expectedSpeaker = null;
      this.emit(true);
    }
    return this.view(true);
  }
  group() {
    return this.cards.filter((c) => c.group === this.route.id);
  }
  voiceChanged() {
    return Boolean(this.expectedSpeaker && this.lastSpeaker && this.lastSpeaker.speaker !== this.expectedSpeaker);
  }
  state(id) {
    return this.states.get(id) || { id, status: 'shelf', token: this.epoch, refs: [] };
  }
  view(full = false) {
    const payload = {
      epoch: this.epoch,
      seq: this.seq,
      route: this.route.id,
      states: [...this.states.values()],
      voiceChanged: this.voiceChanged(),
      voice: this.lastSpeaker && { speaker: this.lastSpeaker.speaker, startMs: this.lastSpeaker.startMs },
    };
    if (full)
      Object.assign(payload, {
        routes: this.routes,
        count: this.cards.length,
        shelf: this.group().map((c) => ({
          id: c.id,
          order: c.order,
          text: c.text,
          priority: c.priority,
          excerpt: c.excerpt,
        })),
      });
    return payload;
  }
  emit(full = false) {
    this.seq++;
    this.notify(this.view(full));
  }
  block(id, reason) {
    const old = this.state(id);
    if (old.status === 'blocked') return false;
    this.states.set(id, { id, status: 'blocked', reason, token: randomUUID(), refs: old.refs });
    return true;
  }
  observe(row, final = false) {
    if (!this.route.count || !row.stream?.endsWith('@' + this.epoch)) return;
    const oldRow = this.rows.get(row.id);
    const previous = [...this.rows.values()]
      .filter((r) => r.id !== row.id && r.startMs <= row.startMs)
      .sort((a, b) => b.startMs - a.startMs);
    const changedSpeaker = oldRow?.speaker && row.speaker && oldRow.speaker !== row.speaker;
    const handoff =
      this.lastSpeaker &&
      row.speaker &&
      this.lastSpeaker.id !== row.id &&
      row.startMs >= this.lastSpeaker.startMs &&
      this.lastSpeaker.speaker !== row.speaker;
    if (row.speaker && (!this.lastSpeaker || row.startMs >= this.lastSpeaker.startMs)) this.lastSpeaker = row;
    const correction =
      isCorrection(row.body) ||
      startsQualification(row.body) ||
      /(?:我不同意|我并不赞成|这句话不对)/u.test(row.body);
    const wrongSpeaker = this.expectedSpeaker && row.speaker && row.speaker !== this.expectedSpeaker;
    const revised =
      changedSpeaker ||
      wrongSpeaker ||
      row.excluded ||
      row.review ||
      reported.test(row.body) ||
      row.status === 'unconfirmed';
    const invalidate = correction || handoff || revised;
    let changed = Boolean(handoff);
    let conflicting = false;
    for (const s of this.states.values()) {
      if (s.status === 'blocked') continue;
      const recent = previous
        .slice(0, 3)
        .filter(
          (p) =>
            s.refs.includes(p.id) &&
            row.startMs - p.endMs <= 30000 &&
            (!p.speaker || !row.speaker || p.speaker === row.speaker),
        );
      const reversal = s.status === 'ready' && recent.some((p) => contradicts(p.body, row.body));
      if (reversal) conflicting = true;
      const affected =
        reversal ||
        (invalidate &&
          (s.refs.includes(row.id) || handoff || (correction && (recent.length || (s.sent && !s.refs.length)))));
      if (affected) {
        changed = this.block(s.id, correction || reversal ? '发言补充或改口' : '发言归属或原话已更新') || changed;
      }
    }
    // Keep only adjacent utterances from one confirmed voice; never rebuild an old claim across a correction.
    const item = {
      ...row,
      body: row.correctedBody ?? row.body,
      barrier: Boolean(correction || revised || handoff || conflicting),
      final,
    };
    this.rows.set(row.id, item);
    while (this.rows.size > 14) this.rows.delete(this.rows.keys().next().value);
    if (correction || revised || conflicting) {
      if (changed) this.emit();
      return;
    }
    const chain = [item];
    for (const p of previous.slice(0, 3)) {
      const next = chain[0];
      if (
        next.barrier ||
        p.barrier ||
        !p.final ||
        !p.speaker ||
        p.speaker !== row.speaker ||
        p.stream !== row.stream ||
        next.startMs - p.endMs > 3600 ||
        p.endMs > next.startMs + 120
      )
        break;
      chain.unshift(p);
    }
    const newest = normalize(item.body),
      group = this.group();
    const choices = [];
    // Match the shortest sufficient window to avoid dragging unrelated segments into a card's evidence.
    for (const card of group) {
      let best = null;
      for (let n = 1; n <= chain.length; n++) {
        const source = chain.slice(-n),
          spoken = normalize(source.map((r) => r.body).join('')).slice(-260);
        const score = grade(card, spoken, newest);
        if (!score) continue;
        const hit = { ...score, id: card.id, refs: source.map((r) => r.id) };
        if (!best || (hit.ready && !best.ready) || (hit.ready === best.ready && hit.score > best.score))
          best = hit;
        if (hit.ready) break;
      }
      if (best) choices.push(best);
    }
    choices.sort((a, b) => Number(b.ready) - Number(a.ready) || b.score - a.score);
    const strongest = choices[0];
    for (const prior of this.states.values()) {
      if (!['ready', 'hint'].includes(prior.status) || !prior.refs.includes(row.id)) continue;
      if (prior.id !== strongest?.id || (prior.status === 'ready' && !strongest.ready)) {
        if (prior.status === 'hint' && !prior.sent) {
          this.states.delete(prior.id);
          changed = true;
        } else changed = this.block(prior.id, '识别原话已修订') || changed;
      }
    }
    if (strongest) {
      if (strongest.ready && row.speaker) this.expectedSpeaker ??= row.speaker;
      if (!row.speaker && this.expectedSpeaker && this.lastSpeaker?.speaker !== this.expectedSpeaker)
        strongest.ready = false;
      const prior = this.state(strongest.id);
      const overlap = prior.refs.some((id) => strongest.refs.includes(id));
      if (!(prior.status === 'blocked' && overlap) && !(prior.status === 'ready' && !strongest.ready)) {
        const status = strongest.ready ? 'ready' : 'hint';
        const stable = prior.status === status && overlap;
        const refs = strongest.refs;
        if (!stable || prior.final !== final || prior.refs.join() !== refs.join()) {
          this.states.set(prior.id, {
            id: prior.id,
            status,
            token: stable ? prior.token : randomUUID(),
            refs,
            final,
            sent: (stable && prior.sent) || false,
            ...(stable && prior.sent ? { sentVersion: prior.sentVersion } : {}),
            at: stable ? prior.at : Date.now(),
          });
          changed = true;
        }
      }
    }
    if (changed) this.emit();
  }
  resolve(ref, manual = false, replay = false) {
    const card = this.group().find((c) => c.id === ref?.id),
      state = this.state(ref?.id);
    if (
      !card ||
      ref.epoch !== this.epoch ||
      ref.token !== state.token ||
      state.status === 'blocked' ||
      (!manual && state.status !== 'ready') ||
      (state.sent && !replay)
    )
      reject();
    return {
      kind: 'quote',
      text: card.text,
      layout: card.layout,
      prepared: { id: card.id, epoch: this.epoch, token: state.token, manual },
    };
  }
  resolveForSend(ref, manual, repeatOf) {
    if (repeatOf === undefined) return this.resolve(ref, manual);
    const state = this.state(ref?.id);
    if (!Number.isSafeInteger(repeatOf) || !state.sent || state.sentVersion !== repeatOf) reject();
    return this.resolve(ref, manual, true);
  }
  sent(ref, version) {
    const state = this.state(ref.id);
    this.states.set(ref.id, { ...state, sent: true, sentVersion: version });
    this.emit();
  }
}
