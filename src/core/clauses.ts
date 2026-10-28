import type { Clause, ClausePart } from './types';
import { normalize } from './text';

const RIDER = /^(\d+(?:-\d+)?)\s+(.{2,60}특별약관)$/; // 앞 번호가 있는 특약 머리글
const RIDER_HEAD = /^\d+(?:-\d+)?\s+\S/; // 두 줄로 쪼개진 머리글의 첫 줄
export const UNKNOWN_RIDER = '(주인 미상)';
const CHAPTER = /제\s*\d+\s*장|「/; // 장 제목·본문 속 인용은 머리글이 아님
const ART_A = /^제\s*(\d+)\s*조(?:의\s*(\d+))?\s*[(（](.+?)[)）]/;
const ART_B = /^(\d+(?:-\d+)?)\.\s*\((.+?)\)$/; // 줄 끝까지 제목뿐이어야 조 줄(본문 속 인용 '15.(계약…)에서'와 구별)
const ANNEX = /^【별표(\d+(?:[-.]\d+)?)】\s*(.+)$/;
const ANNEX_REF = /【별표(\d+(?:[-.]\d+)?)】/g;

// 약관 원문을 조항 목록으로 나눈다.
export function splitClauses(raw: string, policyId: string): Clause[] {
  // 1) 버릴 줄 걸러내기 + 두 줄로 쪼개진 특약 머리글 합치기
  const lines: string[] = [];
  for (const l of normalize(raw).split('\n')) {
    const line = l.trim();
    // 빈 줄, 한 글자(여백), 숫자만(쪽 번호), ===== 줄, 목차 점선 줄
    if (line === '' || [...line].length === 1 || /^\d+$/.test(line) || line.startsWith('=====') || line.includes('···')) continue;
    const prev = lines[lines.length - 1];
    if (line.endsWith('특별약관') && !RIDER.test(line) && prev !== undefined
      && RIDER_HEAD.test(prev) && !prev.endsWith('특별약관') && prev.length <= 60) {
      lines[lines.length - 1] = prev + (line === '특별약관' ? ' ' : '') + line;
    } else {
      lines.push(line);
    }
  }

  // 2) 본문 시작점: 첫 조 줄. 그 앞의 마지막 '보통약관' 단독 줄부터 읽는다(앞쪽 목차 건너뜀)
  const first = lines.findIndex((l) => ART_A.test(l) || ART_B.test(l));
  if (first < 0) return [];
  let start = first;
  for (let i = first; i >= 0; i--) {
    if (lines[i] === '보통약관') { start = i; break; }
  }

  const out: Clause[] = [];
  const queue: { num: string; name: string }[] = []; // 연달아 나온 특약 머리글 대기열
  let part: ClausePart = '보통약관';
  let rider: string | null = null;
  let cur: Clause | null = null;
  const seen = new Map<string, number>();

  const open = (p: ClausePart, r: string | null, article: string, title: string, rest: string) => {
    // 같은 id가 또 나오면 '#2', '#3' … 을 붙여 id를 유일하게 한다
    const base = `${policyId}:${p}:${r ?? '-'}:${article}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    cur = {
      id: n === 1 ? base : `${base}#${n}`, policyId, part: p, rider: r, article, title,
      text: rest, isExclusion: /지급하지 않는|보상하지 않는/.test(title), annexRefs: [],
    };
    out.push(cur);
  };

  for (const line of lines.slice(start)) {
    // 단독 '보통약관'·'특별약관' 줄은 구역 표시
    if (line === '보통약관' || line === '특별약관') {
      part = line;
      rider = null;
      queue.length = 0;
      cur = null;
      continue;
    }
    const rd = line.match(RIDER);
    if (rd && !CHAPTER.test(rd[2])) {
      // '4 …' 바로 뒤에 '4-1 …'이 오면 앞의 것은 묶음 제목일 뿐 본문이 없다
      if (rd[1].includes('-') && queue.length > 0 && queue[queue.length - 1].num === rd[1].split('-')[0]) queue.pop();
      queue.push({ num: rd[1], name: rd[2] });
      part = '특별약관';
      cur = null;
      continue;
    }
    if (CHAPTER.test(line) && line.endsWith('특별약관')) continue; // 장 제목 줄
    const an = line.match(ANNEX);
    if (an && !/참조\)?$/.test(line)) {
      part = '별표';
      rider = null;
      open('별표', null, `별표${an[1]}`, an[2], '');
      continue;
    }
    if (part !== '별표') {
      const a = line.match(ART_A);
      const b = a ? null : line.match(ART_B);
      // 대기 중인 머리글이 없는 1조, 또는 주인(특약)이 없는 조각은 버리지 않고 '(주인 미상)' 특약으로 보존한다
      const num = a ? a[1] : b ? b[1] : '';
      if (part === '특별약관' && (a || b) && (num === '1' ? queue.length === 0 : rider === null)) {
        rider = UNKNOWN_RIDER;
      }
      if (a || b) {
        const article = a ? a[1] + (a[2] ? `의${a[2]}` : '') : b![1];
        const title = a ? a[3] : b![2];
        const rest = line.slice(a ? a[0].length : b![0].length).trim();
        if (part === '특별약관' && article === '1' && queue.length > 0) rider = queue.shift()!.name;
        open(part, part === '보통약관' ? null : rider, article, title, rest);
        continue;
      }
    }
    if (cur) {
      const c: Clause = cur;
      c.text = c.text ? `${c.text}\n${line}` : line;
    }
  }

  for (const c of out) {
    c.annexRefs = [...new Set([...c.text.matchAll(ANNEX_REF)].map((m) => `별표${m[1]}`))];
  }
  return out;
}
