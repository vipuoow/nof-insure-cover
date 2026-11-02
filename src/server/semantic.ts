import type { Clause } from '../core/types';
import { similarities } from './embed';

export interface SemanticIo {
  embed(texts: string[], kind: 'query' | 'passage'): Promise<number[][]>;
  load(policyKey: string): Promise<Map<string, number[]>>;
  save(policyKey: string, vectors: Map<string, number[]>): Promise<void>;
}

const BATCH = 32; // 조항이 수천 개라 한 번에 모델에 넣지 않는다

// 질문과 각 조항의 의미 유사도(후보 안에서 0~1). 조항 임베딩은 약관별로 한 번 계산해 저장하고 다시 쓴다
// 결과는 findRelevant의 semantic 인자로 넘긴다
// policyKey는 약관 본문이 바뀌면 함께 바뀌어야 한다(예: 약관 본문의 해시). 저장된 임베딩은 고치지 않으므로
// 같은 열쇠로 개정판을 넣으면 옛 조항 뜻으로 비교하게 된다
export async function semanticScores(question: string, clauses: Clause[], policyKey: string, io: SemanticIo): Promise<Map<string, number>> {
  const vectors = await ensureVectors(clauses, policyKey, io);
  const [q] = await io.embed([question], 'query');
  return similarities(q, new Map(clauses.map((c) => [c.id, vectors.get(c.id)!])));
}

// 조항 뜻 정보를 약관별로 한 번만 계산한다: 저장된 것을 읽고, 없는 조항만 계산해 저장한 뒤 전체를 돌려준다
export async function ensureVectors(clauses: Clause[], policyKey: string, io: SemanticIo): Promise<Map<string, number[]>> {
  const vectors = await io.load(policyKey);
  const missing = clauses.filter((c) => !vectors.has(c.id));
  for (let i = 0; i < missing.length; i += BATCH) {
    const part = missing.slice(i, i + BATCH);
    const out = await io.embed(part.map((c) => `${c.title}\n${c.text}`), 'passage');
    const fresh = new Map(part.map((c, j) => [c.id, out[j]]));
    await io.save(policyKey, fresh);
    for (const [k, v] of fresh) vectors.set(k, v);
  }
  return vectors;
}
