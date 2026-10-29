import { createHash } from 'node:crypto';
import type { AiProvider } from '../core/ai/provider';
import { readCertificate } from '../core/certificate';
import { splitClauses } from '../core/clauses';
import { buildMyCoverage, extractCoverages } from '../core/coverage';
import { judge } from '../core/judge';
import { normalize } from '../core/text';
import type { Clause, MyCoverage, Verdict } from '../core/types';
import { similarities } from './embed';
import { ensureVectors, type SemanticIo } from './semantic';
import type { createStore } from './store';

type Store = ReturnType<typeof createStore>;
export interface FlowDeps { store: Store; ai: AiProvider; embed: SemanticIo['embed']; }

// 약관 열쇠: 정리한 본문의 해시. 약관이 개정되면 열쇠가 바뀌어 조항 뜻을 새로 계산한다
export const termsKey = (raw: string) => createHash('sha256').update(normalize(raw)).digest('hex').slice(0, 16);

const MAX_TERMS = 20; // 메모리에 담아 둘 약관 수. 넘치면 가장 오래 안 쓴 것부터 버린다

export function createFlow({ store, ai, embed }: FlowDeps) {
  const io: SemanticIo = { embed, load: (k) => store.loadClauseEmbeddings(k), save: (k, v) => store.saveClauseEmbeddings(k, v) };
  const memo = new Map<string, Promise<{ clauses: Clause[]; vectors: Map<string, number[]> }>>();

  // 약관별 조항과 조항 뜻. 처음 한 번만 나누고 계산한다 (질문마다 DB에서 수천 개를 읽지 않게)
  function terms(key: string, body?: string) {
    let hit = memo.get(key);
    if (hit) memo.delete(key); // 다시 넣어 맨 뒤(최근 사용)로 보낸다
    else {
      hit = (async () => {
        const text = body ?? (await store.loadTerms(key));
        if (text === null) throw new Error('약관을 찾지 못했습니다');
        const clauses = splitClauses(text, key);
        return { clauses, vectors: await ensureVectors(clauses, key, io) };
      })();
      hit.catch(() => { if (memo.get(key) === hit) memo.delete(key); }); // 실패는 담아 두지 않는다
    }
    memo.set(key, hit);
    if (memo.size > MAX_TERMS) memo.delete(memo.keys().next().value!);
    return hit;
  }

  return {
    // 증권 읽기(개인 정보 가리기) → 약관 저장 → 보장표(가입 특약만) → 저장. 조항 뜻은 여기서 미리 계산한다
    async registerPolicy(userId: string, input: { certificateText: string; termsText: string }): Promise<{ policyId: string; coverageTableId: string; coverage: MyCoverage }> {
      const cert = await readCertificate(input.certificateText, ai);
      const key = termsKey(input.termsText);
      const body = normalize(input.termsText);
      await store.saveTerms(key, body);
      const { clauses } = await terms(key, body);
      const { items } = await extractCoverages(clauses, ai, cert);
      const coverage = buildMyCoverage(key, items, cert);
      const policyId = await store.savePolicy(userId, { productName: cert.productName, certificate: cert, termsKey: key });
      const table = await store.saveCoverageTable(userId, policyId, coverage);
      return { policyId, coverageTableId: table.id, coverage };
    },

    // 내 증권의 최신 보장표로 판정하고 기록에 남긴다
    async ask(userId: string, policyId: string, question: string): Promise<{ recordId: string; verdict: Verdict }> {
      const policy = await store.getPolicy(userId, policyId);
      if (!policy) throw new Error('증권을 찾지 못했습니다');
      const table = (await store.listCoverageTables(userId, policyId)).at(-1);
      if (!table) throw new Error('보장표가 없습니다');
      const { clauses, vectors } = await terms(policy.termsKey);
      const [q] = await embed([question], 'query');
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { rejected, ...verdict } = await judge(question, table.body, clauses, ai, similarities(q, vectors));
      const recordId = await store.saveRecord(userId, { policyId, coverageTableId: table.id, question, verdict });
      return { recordId, verdict };
    },
  };
}
