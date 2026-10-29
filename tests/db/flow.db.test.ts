import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStore } from '../../src/server/store';
import { createFlow, termsKey } from '../../src/server/flow';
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
    enrollments: [{ rider: '골절진단비(치아포함)', amount: 200000, summary: '', period: null }], exemptions: [] }),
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
    const reg = await flow.registerPolicy(user, { certificateText: CERT_TEXT, termsText: TERMS });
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
    await flow.registerPolicy(await store.createUser(), { certificateText: CERT_TEXT, termsText: TERMS });
    expect(counts.passage).toBe(before);
  });

  it('남의 증권으로는 질문할 수 없고 기록도 남지 않는다', async () => {
    const flow = createFlow({ store, ai, embed });
    const owner = await store.createUser();
    const reg = await flow.registerPolicy(owner, { certificateText: CERT_TEXT, termsText: TERMS });
    const other = await store.createUser();
    await expect(flow.ask(other, reg.policyId, QUESTION)).rejects.toThrow('증권을 찾지 못했습니다');
    expect(await store.listRecords(other)).toHaveLength(0);
    expect(await store.listRecords(owner)).toHaveLength(0);
  });

  it('근거를 확인하지 못한 보장됨은 판단 어려움으로 기록된다', async () => {
    const flow = createFlow({ store, ai, embed });
    const user = await store.createUser();
    const reg = await flow.registerPolicy(user, { certificateText: CERT_TEXT, termsText: TERMS });
    answers.judge = judgeAnswer([{ clauseId: idFracture, quote: '약관에 없는 문장을 지어냈습니다' }]);
    const r = await flow.ask(user, reg.policyId, QUESTION);
    expect(r.verdict.kind).toBe('판단 어려움');
    expect((await store.listRecords(user))[0].verdict.kind).toBe('판단 어려움');
  });
});
