import { createHash } from 'node:crypto';
import type { AiProvider } from '../core/ai/provider';
import { maskPii, readCertificate } from '../core/certificate';
import { splitClauses } from '../core/clauses';
import { buildMyCoverage, extractCoverages } from '../core/coverage';
import { judge } from '../core/judge';
import { normalize } from '../core/text';
import type { Clause, MyCoverage, Verdict } from '../core/types';
import { similarities } from './embed';
import { openPdf } from './pdf';
import { ensureVectors, type SemanticIo } from './semantic';
import type { createStore } from './store';

type Store = ReturnType<typeof createStore>;
// 증권: 잠긴 PDF 그대로 또는 쪽별 글자
export type CertificateInput = { pdf: Uint8Array; password?: string } | { pages: string[] };
export interface FlowDeps { store: Store; ai: AiProvider; embed: SemanticIo['embed']; }

// 약관 열쇠: 정리한 본문의 sha256. 약관이 개정되면 열쇠가 바뀌어 조항 뜻을 새로 계산한다
export const termsKey = (raw: string) => createHash('sha256').update(normalize(raw)).digest('hex');

// 약관 글은 여러 사람이 함께 쓰는 공유 표에 남으므로, 증권 등 개인 정보가 섞인 글은 받지 않는다
const PII = [/(?<!\d)\d{6}\s*-\s*[\d*]{7}/, /(?<!\d)01[016789][ .-]?\d{3,4}[ .-]?\d{4}(?!\d)/, /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/];
const MAX_TERMS_CHARS = 10_000_000; // 888쪽 약관이 약 190만 자

// 메모리에 담아 둘 약관 수. 넘치면 가장 오래 안 쓴 것부터 버린다 (약관 하나에 조항 뜻 수십 MB)
const MAX_TERMS = 5;

export function createFlow({ store, ai, embed }: FlowDeps) {
  const io: SemanticIo = { embed, load: (k) => store.loadClauseEmbeddings(k), save: (k, v) => store.saveClauseEmbeddings(k, v) };
  type Entry = { clauses: Clause[]; vectors: Map<string, number[]> | null };
  const memo = new Map<string, Promise<Entry>>();
  const forget = (key: string, p: Promise<Entry>) => { if (memo.get(key) === p) memo.delete(key); };

  async function load(key: string, body?: string): Promise<Entry> {
    const text = body ?? (await store.loadTerms(key));
    // 저장된 본문이 열쇠와 맞는지 확인한다 (바뀐 글로 남의 판정을 하지 않게)
    if (text === null || termsKey(text) !== key) throw new Error('약관을 찾지 못했습니다');
    const clauses = splitClauses(text, key);
    // 조항 뜻 계산(의미 검색)은 덧붙이는 기능이다. 실패하면 낱말로만 찾는다
    const vectors = await ensureVectors(clauses, key, io).catch(() => null);
    return { clauses, vectors };
  }

  // 약관별 조항과 조항 뜻. 처음 한 번만 나누고 계산한다 (질문마다 DB에서 수천 개를 읽지 않게)
  function terms(key: string, body?: string): Promise<Entry> {
    const hit = memo.get(key) ?? load(key, body);
    memo.delete(key); // 다시 넣어 맨 뒤(최근 사용)로 보낸다
    memo.set(key, hit);
    if (memo.size > MAX_TERMS) memo.delete(memo.keys().next().value!);
    // 실패했거나 뜻 계산을 못 한 것은 담아 두지 않아 다음에 다시 시도한다
    hit.then((e) => { if (e.vectors === null) forget(key, hit); }, () => forget(key, hit));
    return hit;
  }

  return {
    // 증권 읽기(담보 줄만 꺼내기) → 약관 저장 → 보장표(가입 특약만) → 저장. 조항 뜻은 여기서 미리 계산한다
    async registerPolicy(userId: string, input: { certificate: CertificateInput; termsText: string }): Promise<{ policyId: string; coverageTableId: string; coverage: MyCoverage }> {
      const body = normalize(input.termsText);
      if (body.length > MAX_TERMS_CHARS) throw new Error('약관 글이 너무 깁니다');
      if (PII.some((r) => r.test(body))) throw new Error('약관 글에 개인 정보로 보이는 내용이 있습니다. 약관만 넣어 주세요');
      if (splitClauses(body, 'check').length === 0) throw new Error('약관에서 조항을 찾지 못했습니다');
      const c = input.certificate;
      const pages = 'pdf' in c ? await openPdf(c.pdf, c.password) : c.pages; // 비밀번호는 여기서만 쓰고 남기지 않는다
      const cert = await readCertificate(pages, ai);
      const key = termsKey(body);
      await store.saveTerms(key, body);
      const { clauses } = await terms(key, body);
      const { items } = await extractCoverages(clauses, ai, cert);
      const coverage = buildMyCoverage(key, items, cert); // 보장표의 policyId 칸에는 약관 열쇠가 들어간다(조항 id와 같은 값)
      const ids = await store.savePolicyWithTable(userId, { productName: cert.productName, certificate: cert, termsKey: key }, coverage);
      return { ...ids, coverage };
    },

    // 내 증권의 최신 보장표로 판정하고 기록에 남긴다
    async ask(userId: string, policyId: string, question: string): Promise<{ recordId: string; verdict: Verdict }> {
      const policy = await store.getPolicy(userId, policyId);
      if (!policy) throw new Error('증권을 찾지 못했습니다');
      const table = (await store.listCoverageTables(userId, policyId)).at(-1);
      if (!table) throw new Error('보장표가 없습니다');
      const { clauses, vectors } = await terms(policy.termsKey);
      const masked = maskPii(question); // AI와 뜻 계산에는 가린 질문만, 기록에는 원문을 암호화해 남긴다
      // 지금 조항의 뜻 정보만 비교한다 (0~1로 펼칠 때 다른 값이 섞이지 않게)
      const mine = vectors && new Map(clauses.flatMap((c) => (vectors.has(c.id) ? [[c.id, vectors.get(c.id)!] as const] : [])));
      const semantic = mine && (await embed([masked], 'query').then(([q]) => similarities(q, mine), () => undefined));
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { rejected, ...verdict } = await judge(masked, table.body, clauses, ai, semantic ?? undefined);
      const recordId = await store.saveRecord(userId, { policyId, coverageTableId: table.id, question, verdict });
      return { recordId, verdict };
    },
  };
}
