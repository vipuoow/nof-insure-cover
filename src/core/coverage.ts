import { z } from 'zod';
import type { Certificate, Clause, CoverageItem, MyCoverage } from './types';
import type { AiProvider } from './ai/provider';
import { RULES, dataBox } from './ai/prompt';
import { parseAiJson } from './ai/json';
import { squash } from './text';
import { UNKNOWN_RIDER } from './clauses';

const schema = z.array(
  z.object({
    rider: z.string().nullable(),
    name: z.string(),
    payout: z.string(),
    exclusions: z.array(z.string()),
    waitingPeriod: z.string().nullable(),
    limits: z.string().nullable(),
    documents: z.array(z.string()),
    sourceClauseIds: z.array(z.string()),
  }),
);

const SHAPE =
  '약관 조항에서 보장 항목을 정리해 다음 JSON 배열로 답하세요: ' +
  '[{"rider":string|null(보통약관은 null),"name":string,"payout":string,"exclusions":string[],' +
  '"waitingPeriod":string|null,"limits":string|null,"documents":string[],"sourceClauseIds":string[](조항 id, 최소 1개)}]';

// 보통약관 + 가입한 특약 + 그 조항이 가리키는 별표만 고른다 (약관 순서, 중복 없음)
export function selectForExtraction(clauses: Clause[], cert: Certificate): Clause[] {
  const keys = new Set(cert.enrollments.map((e) => riderKey(e.rider)));
  const enrolled = (c: Clause) => c.part === '특별약관' && c.rider !== null && c.rider !== UNKNOWN_RIDER && keys.has(riderKey(c.rider));
  const refs = new Set(clauses.filter(enrolled).flatMap((c) => c.annexRefs));
  return clauses.filter((c) => c.part === '보통약관' || enrolled(c) || (c.part === '별표' && refs.has(c.article)));
}

export async function extractCoverages(
  allClauses: Clause[],
  ai: AiProvider,
  cert: Certificate, // 필수: 증권 없이 부르면 가입 안 한 특약의 별표가 섞인다
): Promise<{ items: CoverageItem[]; dropped: number }> {
  const clauses = selectForExtraction(allClauses, cert); // 보낸 조항만 근거로 인정
  const box = dataBox('약관 조항', clauses.map((c) => `[${c.id}] ${c.title}\n${c.text}`).join('\n\n'));
  const answer = await ai.run('extractCoverages', `${RULES}\n${SHAPE}\n${box}`);
  let parsed;
  try {
    parsed = schema.safeParse(parseAiJson(answer));
  } catch {
    throw new Error('AI 응답 형식 오류');
  }
  if (!parsed.success) throw new Error('AI 응답 형식 오류');
  const byId = new Map(clauses.map((c) => [c.id, c]));
  const items: CoverageItem[] = [];
  let dropped = 0;
  for (const it of parsed.data) {
    const ids = it.sourceClauseIds.filter((id) => byId.has(id)); // 실제 조항만 남김
    if (ids.length === 0) {
      dropped++; // 원문 없는 요약은 버림
      continue;
    }
    // 특약 이름은 AI가 쓴 글자가 아니라 근거 조항의 것으로 고정한다 (보통약관·별표는 null이라 제외)
    const riders = new Set(ids.map((id) => byId.get(id)!.rider).filter((r): r is string => r !== null));
    if (riders.size > 1) dropped++; // 서로 다른 특약의 조항을 섞은 항목은 버림
    else if (riders.size === 0 && it.rider?.trim()) dropped++; // 특약이라 해 놓고 특약 근거가 없으면 버림
    else items.push({ ...it, rider: [...riders][0] ?? null, sourceClauseIds: ids });
  }
  return { items, dropped };
}

export function riderKey(name: string): string {
  return squash(name).replace(/(특별약관|\(갱신형\)|\(비갱신형\)|\(비갱신형\/갱신형\))+$/, '');
}

export function buildMyCoverage(policyId: string, items: CoverageItem[], cert: Certificate): MyCoverage {
  const out: MyCoverage['items'] = items
    .filter((i) => i.rider === null)
    .map((i) => ({ ...i, amount: null, enrolledAs: null, insured: null }));
  const unmatched: MyCoverage['unmatched'] = [];
  for (const e of cert.enrollments) {
    // 주인 미상 조항은 짝짓지 않고, 같은 특약의 항목은 모두 붙인다
    const hits = items.filter((i) => i.rider !== null && i.rider !== UNKNOWN_RIDER && riderKey(i.rider) === riderKey(e.rider));
    for (const hit of hits) out.push({ ...hit, amount: e.amount, enrolledAs: e.rider, insured: e.insured });
    if (hits.length === 0) unmatched.push(e);
  }
  return { policyId, items: out, unmatched, exemptions: cert.exemptions };
}
