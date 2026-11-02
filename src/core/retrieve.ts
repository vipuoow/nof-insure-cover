import type { Clause } from './types';

// 공백·문장부호로 자르고 2글자 이상인 낱말만 남긴다
const tokens = (s: string) => [...new Set(s.split(/[^0-9A-Za-z가-힣]+/).filter((t) => t.length >= 2))];

// 낱말의 앞부분(2글자 이상)이 글에 들어 있으면 일치 (조사·어미 "골절됐어요" -> "골절")
const hits = (word: string, hay: string) => {
  for (let n = word.length; n >= 2; n--) if (hay.includes(word.slice(0, n))) return true;
  return false;
};

// 낱말마다 조항당 한 번만 센다: 특약 이름·제목에서 맞으면 3점, 본문에서만 맞으면 1점
function score(words: string[], c: Clause): number {
  const head = `${c.title} ${c.rider ?? ''}`;
  return words.reduce((s, w) => s + (hits(w, head) ? 3 : hits(w, c.text) ? 1 : 0), 0);
}

// 누가·무엇이 보장 대상인지 정한 범위 조항. 판정에 꼭 필요하지만 그것만으로는 지급 근거가 아니다(judge)
export const isScope = (c: Clause) => /피보험자의범위|보장의범위/.test(c.title.replace(/\s/g, ''));
// 보장 여부를 가르는 조항: 지급사유와 범위 조항 (가입 범위 안에서 항상 넣는다)
const isCore = (c: Clause) => c.title.replace(/\s/g, '').includes('지급사유') || isScope(c);

export const SEMANTIC_WEIGHT = 5; // 의미 점수(0~1)에 곱하는 값. 제목 일치(3점)보다 조금 크게

// riders(가입한 특약 이름, Clause.rider와 같은 표기)를 주면 보통약관 + 그 특약만 대상으로 삼는다
// semantic(조항 id → 질문과의 의미 유사도 0~1)을 주면 낱말 점수에 더한다. 계산은 부르는 쪽에서 한다
export function findRelevant(question: string, clauses: Clause[], limit = 8, riders?: string[], semantic?: Map<string, number>): Clause[] {
  const words = tokens(question);
  const enrolled = riders && new Set(riders);
  const inScope = (c: Clause) => !enrolled || (c.part === '보통약관' || (c.rider !== null && enrolled.has(c.rider)));
  const top = clauses
    .map((c, i) => ({ i, s: score(words, c) + SEMANTIC_WEIGHT * (semantic?.get(c.id) ?? 0) }))
    .filter((x) => x.s > 0 && inScope(clauses[x.i]) && (!enrolled || clauses[x.i].part !== '별표'))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .slice(0, limit)
    .map((x) => clauses[x.i]);
  const refs = new Set(top.flatMap((c) => c.annexRefs));
  // 약관 순서대로 걸러 내므로 중복이 없다
  return clauses.filter((c) => {
    if (c.part === '별표') return refs.has(c.article);
    if (!inScope(c)) return false;
    return top.includes(c) || c.isExclusion || (!!enrolled && isCore(c));
  });
}
