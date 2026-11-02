import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStore } from '../../src/server/store';
import { createFlow, termsKey } from '../../src/server/flow';
import { PdfError } from '../../src/server/pdf';
import type { AiTask } from '../../src/core/ai/provider';

// 개발 전용 접속 정보 (deploy/compose.dev.yaml, db/schema.sql)
const ADMIN = process.env.DATABASE_ADMIN_URL ?? 'postgres://postgres:dev_only_postgres@127.0.0.1:55432/algo';
const APP = process.env.DATABASE_URL ?? 'postgres://algo_app:dev_only_algo_app@127.0.0.1:55432/algo';

const admin = new pg.Pool({ connectionString: ADMIN });
const pool = new pg.Pool({ connectionString: APP });
const store = createStore(pool, randomBytes(32));

const TERMS = readFileSync(new URL('../../src/core/__fixtures__/sample-policy.txt', import.meta.url), 'utf8');
const KEY = termsKey(TERMS);
const idFracture = `${KEY}:특별약관:골절진단비(치아포함) 특별약관:1`;
const CERT_TEXT = '계약자 홍길동 010-1234-5678\n골절진단비(치아포함) 20만원';
const QUESTION = '계단에서 넘어져 손목이 골절됐어요';

// 가짜 AI: 일마다 정해 둔 답, 받은 요청문은 남겨 둔다
const answers: Record<AiTask, string> = {
  readCertificate: JSON.stringify({ productName: '무배당 가짜튼튼건강보험2401', contractDate: null,
    enrollments: [{ rider: '골절진단비(치아포함)', amount: 200000, summary: '', period: null, insured: '주피보험자' }], exemptions: [] }),
  extractCoverages: JSON.stringify([{ rider: '골절진단비(치아포함) 특별약관', name: '골절진단비(치아포함)', payout: '진단비',
    exclusions: [], waitingPeriod: null, limits: null, documents: [], sourceClauseIds: [idFracture] }]),
  judge: '',
};
const judgeAnswer = (citations: object[]) =>
  JSON.stringify({ kind: '보장됨', items: [], amount: null, citations, caveats: [], documents: [] });
const goodQuote = { clauseId: idFracture, quote: '피보험자가 상해로 골절로 진단을 받은 경우' };
const prompts: { task: AiTask; prompt: string }[] = [];
const ai = { run: async (task: AiTask, prompt: string) => { prompts.push({ task, prompt }); return answers[task]; } };

// 가짜 임베딩(384차원): 조항·질문을 몇 개 계산했는지 센다
const counts = { passage: 0, query: 0 };
const embed = async (texts: string[], kind: 'query' | 'passage') => {
  counts[kind] += texts.length;
  return texts.map((t) => Array.from({ length: 384 }, (_, i) => (i === t.length % 384 ? 1 : 0.01)));
};

beforeAll(async () => {
  await admin.query('drop schema public cascade; create schema public;');
  await admin.query(readFileSync(new URL('../../db/schema.sql', import.meta.url), 'utf8'));
});
afterAll(async () => { await pool.end(); await admin.end(); });

describe('질문 → 판정 흐름 (실제 PostgreSQL, 가짜 AI)', () => {
  it('증권 등록 → 질문 → 판정이 기록에 남는다. 조항 뜻은 등록 때 계산한다', async () => {
    const flow = createFlow({ store, ai, embed });
    const user = await store.createUser();
    const reg = await flow.registerPolicy(user, { certificate: { pages: [CERT_TEXT] }, termsText: TERMS });
    expect(reg.coverage.items.map((i) => i.name)).toEqual(['골절진단비(치아포함)']);
    expect(prompts.find((p) => p.task === 'readCertificate')!.prompt).not.toContain('홍길동'); // 개인 정보는 가려서 보낸다
    expect(counts.passage).toBeGreaterThan(0);

    const before = { ...counts };
    answers.judge = judgeAnswer([goodQuote]);
    const r = await flow.ask(user, reg.policyId, QUESTION);
    expect(r.verdict.kind).toBe('보장됨');
    expect(r.verdict.amount).toBe('골절진단비(치아포함) 200,000원');
    expect(counts).toEqual({ passage: before.passage, query: before.query + 1 }); // 질문 때는 질문 하나만 계산

    const list = await store.listRecords(user);
    expect(list.map((x) => [x.id, x.question, x.verdict.kind])).toEqual([[r.recordId, QUESTION, '보장됨']]);
    expect(list[0].verdict).not.toHaveProperty('rejected');
  });

  it('같은 약관을 다른 사람이 등록하면 저장된 조항 뜻을 다시 쓴다', async () => {
    const flow = createFlow({ store, ai, embed }); // 새 흐름(메모리 비어 있음)
    const before = counts.passage;
    await flow.registerPolicy(await store.createUser(), { certificate: { pages: [CERT_TEXT] }, termsText: TERMS });
    expect(counts.passage).toBe(before);
  });

  it('남의 증권으로는 질문할 수 없고 기록도 남지 않는다', async () => {
    const flow = createFlow({ store, ai, embed });
    const owner = await store.createUser();
    const reg = await flow.registerPolicy(owner, { certificate: { pages: [CERT_TEXT] }, termsText: TERMS });
    const other = await store.createUser();
    await expect(flow.ask(other, reg.policyId, QUESTION)).rejects.toThrow('증권을 찾지 못했습니다');
    expect(await store.listRecords(other)).toHaveLength(0);
    expect(await store.listRecords(owner)).toHaveLength(0);
  });

  it('질문의 개인 정보는 가려서 AI에 보내고, 기록에는 원문을 암호화해 남긴다', async () => {
    const flow = createFlow({ store, ai, embed });
    const user = await store.createUser();
    const reg = await flow.registerPolicy(user, { certificate: { pages: [CERT_TEXT] }, termsText: TERMS });
    answers.judge = judgeAnswer([goodQuote]);
    const q = `${QUESTION} 연락은 010-9876-5432로 주세요`;
    prompts.length = 0;
    await flow.ask(user, reg.policyId, q);
    expect(prompts.find((p) => p.task === 'judge')!.prompt).not.toContain('9876');
    expect((await store.listRecords(user))[0].question).toBe(q);
  });

  it('개인 정보가 섞였거나 조항이 없는 약관 글은 받지 않는다', async () => {
    const flow = createFlow({ store, ai, embed });
    const user = await store.createUser();
    await expect(flow.registerPolicy(user, { certificate: { pages: [CERT_TEXT] }, termsText: `${TERMS}\n주민등록번호 900101-1234567` })).rejects.toThrow('개인 정보');
    await expect(flow.registerPolicy(user, { certificate: { pages: [CERT_TEXT] }, termsText: '약관이 아닌 글' })).rejects.toThrow('조항');
    const n = await admin.query('select count(*)::int as n from policies where user_id = $1', [user]);
    expect(n.rows[0].n).toBe(0);
  });

  it('조항 뜻 계산이 실패해도 등록과 질문은 된다 (낱말로만 찾기)', async () => {
    const broken = async () => { throw new Error('모델 내려받기 실패'); };
    const flow = createFlow({ store, ai, embed: broken });
    const user = await store.createUser();
    await admin.query('delete from clause_embeddings where policy_key = $1', [KEY]); // 처음 등록하는 약관처럼
    const reg = await flow.registerPolicy(user, { certificate: { pages: [CERT_TEXT] }, termsText: TERMS });
    answers.judge = judgeAnswer([goodQuote]);
    expect((await flow.ask(user, reg.policyId, QUESTION)).verdict.kind).toBe('보장됨');
  });

  it('약관 열쇠는 sha256 전체이고, 저장된 본문이 열쇠와 다르면 쓰지 않는다', async () => {
    expect(KEY).toMatch(/^[0-9a-f]{64}$/);
    const user = await store.createUser();
    const reg = await createFlow({ store, ai, embed }).registerPolicy(user, { certificate: { pages: [CERT_TEXT] }, termsText: TERMS });
    await admin.query("update terms set body = body || '\n제98조(바꿔치기)\n남이 바꾼 글' where terms_key = $1", [KEY]);
    await expect(createFlow({ store, ai, embed }).ask(user, reg.policyId, QUESTION)).rejects.toThrow('약관');
    await admin.query("update terms set body = replace(body, '\n제98조(바꿔치기)\n남이 바꾼 글', '') where terms_key = $1", [KEY]);
  });

  it('근거를 확인하지 못한 보장됨은 판단 어려움으로 기록된다', async () => {
    const flow = createFlow({ store, ai, embed });
    const user = await store.createUser();
    const reg = await flow.registerPolicy(user, { certificate: { pages: [CERT_TEXT] }, termsText: TERMS });
    answers.judge = judgeAnswer([{ clauseId: idFracture, quote: '약관에 없는 문장을 지어냈습니다' }]);
    const r = await flow.ask(user, reg.policyId, QUESTION);
    expect(r.verdict.kind).toBe('판단 어려움');
    expect((await store.listRecords(user))[0].verdict.kind).toBe('판단 어려움');
  });

  it('registers from locked pdf without sending the certificate to AI', async () => {
    const flow = createFlow({ store, ai, embed });
    const user = await store.createUser();
    const pdf = new Uint8Array(readFileSync(new URL('../../src/server/__fixtures__/locked-sample.pdf', import.meta.url)));
    const before = prompts.filter((p) => p.task === 'readCertificate').length;
    const reg = await flow.registerPolicy(user, { certificate: { pdf, password: '900101' }, termsText: TERMS });
    expect(prompts.filter((p) => p.task === 'readCertificate').length).toBe(before);
    expect([...reg.coverage.items, ...reg.coverage.unmatched].some((e) => 'insured' in e && e.insured === '주피보험자')).toBe(true);
    expect((await store.getPolicy(user, reg.policyId))?.termsKey).toBe(KEY);
  });

  it('wrong password stores nothing', async () => {
    const flow = createFlow({ store, ai, embed });
    const user = await store.createUser();
    const pdf = new Uint8Array(readFileSync(new URL('../../src/server/__fixtures__/locked-sample.pdf', import.meta.url)));
    const count = async () => Number((await admin.query('select count(*) from policies')).rows[0].count);
    const n = await count();
    const err = await flow.registerPolicy(user, { certificate: { pdf, password: '000000' }, termsText: TERMS }).catch((e) => e);
    expect(err).toBeInstanceOf(PdfError);
    expect(err.code).toBe('WRONG_PASSWORD');
    expect(await count()).toBe(n);
  });
});
