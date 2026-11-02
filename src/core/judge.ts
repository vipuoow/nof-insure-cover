import { z } from 'zod';
import type { Citation, Clause, MyCoverage, Verdict } from './types';
import { VERDICTS } from './types';
import type { AiProvider } from './ai/provider';
import { RULES, dataBox } from './ai/prompt';
import { parseAiJson } from './ai/json';
import { findRelevant, isScope } from './retrieve';
import { squash } from './text';

const schema = z.object({
  kind: z.enum(VERDICTS),
  items: z.array(z.string()),
  amount: z.string().nullable(),
  citations: z.array(z.object({ clauseId: z.string(), quote: z.string() })),
  caveats: z.array(z.string()),
  documents: z.array(z.string()),
});

const SHAPE =
  '질문에 대한 판정을 다음 JSON으로 답하세요: {"kind":"보장됨|조건부|보장 안 됨|판단 어려움","items":string[],' +
  '"amount":string|null,"citations":[{"clauseId":조항 id,"quote":조항 원문에서 그대로 옮긴 문장}],"caveats":string[],"documents":string[]}';

export const MIN_QUOTE = 10; // 너무 짧은 인용은 아무 데나 들어 있어 근거가 못 된다

// 조항이 실제로 있고 인용문이 그 본문 안에 있을 때만 유효 (공백 무시)
export function verifyCitations(citations: Citation[], clauses: Clause[]): { valid: Citation[]; rejected: Citation[] } {
  const byId = new Map(clauses.map((c) => [c.id, squash(c.text)]));
  const valid: Citation[] = [];
  const rejected: Citation[] = [];
  for (const c of citations) {
    const text = byId.get(c.clauseId);
    const q = squash(c.quote);
    (text !== undefined && q.length >= MIN_QUOTE && text.includes(q) ? valid : rejected).push(c);
  }
  return { valid, rejected };
}

// 글에 나온 숫자 묶음이 같으면 같은 금액으로 본다 ("200,000원" vs "골절진단비 200,000원")
function sameAmounts(ai: string, ours: string): boolean {
  const nums = (t: string) => (t.match(/\d[\d,]*/g) ?? []).map((n) => n.replace(/,/g, '')).filter((n) => n.length >= 3).sort().join('|');
  return nums(ai) === nums(ours);
}

export async function judge(
  question: string,
  my: MyCoverage,
  clauses: Clause[],
  ai: AiProvider,
  semantic?: Map<string, number>, // 질문과 조항의 의미 유사도(0~1), 없으면 낱말로만 찾는다
): Promise<Verdict & { rejected: Citation[] }> {
  // 특약 이름은 AI가 쓴 글자가 아니라 근거 조항의 것을 쓴다
  const rider = new Map(clauses.map((c) => [c.id, c.rider]));
  const riders = [...new Set(my.items.flatMap((i) => i.sourceClauseIds.map((id) => rider.get(id) ?? null)).filter((r): r is string => r !== null))];
  const relevant = findRelevant(question, clauses, 8, riders, semantic);
  const prompt = [
    RULES,
    SHAPE,
    dataBox('내 보장표', JSON.stringify(my.items)),
    dataBox('부담보', JSON.stringify(my.exemptions)),
    dataBox('관련 조항', relevant.map((c) => `[${c.id}] ${c.title}\n${c.text}`).join('\n\n')),
    dataBox('질문', question),
  ].join('\n');
  const answer = await ai.run('judge', prompt);
  let parsed;
  try {
    parsed = schema.safeParse(parseAiJson(answer));
  } catch {
    throw new Error('AI 응답 형식 오류');
  }
  if (!parsed.success) throw new Error('AI 응답 형식 오류');
  const { citations, ...rest } = parsed.data;
  const { valid, rejected } = verifyCitations(citations, relevant); // 보낸 조항만 근거로 인정
  const caveats = [...rest.caveats];
  let kind = rest.kind;
  const byId = new Map(relevant.map((c) => [c.id, c]));
  // 보장 근거는 면책이 아니고, 내 보장표 항목의 "그 항목 자체" 근거 조항이어야 한다.
  // 특약 항목은 그 특약 조항만, 보통약관 항목은 보통약관 조항만 인정한다. 항목에 섞여 들어간 공통 조항·별표·범위 조항은 근거가 못 된다
  const all = new Map(clauses.map((c) => [c.id, c]));
  const anchors = (i: MyCoverage['items'][number]) => i.sourceClauseIds.filter((id) => {
    const c = all.get(id);
    return c !== undefined && c.part !== '별표' && !isScope(c) && (i.rider !== null ? c.rider === i.rider : c.part === '보통약관');
  });
  const own = new Set(my.items.flatMap(anchors));
  const supportIds = new Set(valid.filter((c) => !byId.get(c.clauseId)?.isExclusion && own.has(c.clauseId)).map((c) => c.clauseId));
  if (valid.length === 0 || ((kind === '보장됨' || kind === '조건부') && supportIds.size === 0)) {
    kind = '판단 어려움';
    caveats.unshift('약관에서 근거 조항을 확인하지 못했습니다. 보험사에 확인해 보세요.');
  }
  else if (rejected.length > 0) caveats.push('AI가 댄 근거 중 일부를 약관에서 확인하지 못해 제외했습니다.');
  if (my.unmatched.length > 0) {
    caveats.push(`증권의 일부 담보를 약관에서 찾지 못해 판정에서 빠졌습니다: ${my.unmatched.map((e) => e.rider).join(', ')}`);
  }
  // 항목 이름과 금액은 AI 글이 아니라 근거와 겹치는 보장표 항목으로 만든다
  const names = new Set(my.items.map((i) => i.name));
  let items = rest.items.filter((n) => names.has(n)); // 보장표에 없는 이름은 내보내지 않는다
  let amount: string | null = null;
  if (kind === '보장됨' || kind === '조건부') {
    const matched = my.items.filter((i) => anchors(i).some((id) => supportIds.has(id)));
    items = matched.map((i) => i.name);
    const parts = matched
      .filter((i) => i.amount !== null)
      .map((i) => `${i.name} ${i.amount!.toLocaleString('ko-KR')}원`);
    amount = parts.length > 0 ? parts.join(', ') : null;
    if (rest.amount !== null && amount !== null && !sameAmounts(rest.amount, amount)) {
      caveats.push('AI가 말한 금액이 보장표와 달라 보장표 금액으로 안내합니다.');
    }
  }
  return { ...rest, kind, items, amount, citations: valid, caveats, disclaimer: '최종 지급 여부는 보험사가 결정합니다', rejected };
}
