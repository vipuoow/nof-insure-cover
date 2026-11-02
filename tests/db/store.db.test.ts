import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStore } from '../../src/server/store';
import type { Certificate, MyCoverage, Verdict } from '../../src/core/types';

// 개발 전용 접속 정보 (deploy/compose.dev.yaml, db/schema.sql)
const ADMIN = process.env.DATABASE_ADMIN_URL ?? 'postgres://postgres:dev_only_postgres@127.0.0.1:55432/algo';
const APP = process.env.DATABASE_URL ?? 'postgres://algo_app:dev_only_algo_app@127.0.0.1:55432/algo';

const key = randomBytes(32);
const admin = new pg.Pool({ connectionString: ADMIN });
const pool = new pg.Pool({ connectionString: APP });
const store = createStore(pool, key);

const cert: Certificate = { productName: '무배당 가짜튼튼건강보험2401', contractDate: null, enrollments: [], exemptions: [] };
const table = (n: number): MyCoverage => ({ policyId: 'p1', items: [], unmatched: [], exemptions: [{ body: `무릎${n}`, years: 5 }] });
const verdict: Verdict = { kind: '보장됨', items: ['가짜진단비'], amount: '가짜진단비 200,000원', citations: [], caveats: [], documents: [], disclaimer: '최종 지급 여부는 보험사가 결정합니다' };
const QUESTION = '계단에서 넘어져 손목이 부러졌어요';

async function seed() {
  const user = await store.createUser();
  await store.saveTerms('약관1', '보통약관 본문');
  const policyId = await store.savePolicy(user, { productName: cert.productName, certificate: cert, termsKey: '약관1' });
  const t = await store.saveCoverageTable(user, policyId, table(1));
  const recordId = await store.saveRecord(user, { policyId, coverageTableId: t.id, question: QUESTION, verdict });
  return { user, policyId, tableId: t.id, recordId };
}

beforeAll(async () => {
  await admin.query('drop schema public cascade; create schema public;');
  await admin.query(readFileSync(new URL('../../db/schema.sql', import.meta.url), 'utf8'));
});
afterAll(async () => { await pool.end(); await admin.end(); });

describe('store (실제 PostgreSQL)', () => {
  it('저장한 기록을 되읽고, 결과는 마지막 것이 현재', async () => {
    const { user, recordId } = await seed();
    await store.addOutcome(user, recordId, { status: '미청구', amount: null, reason: null });
    await store.addOutcome(user, recordId, { status: '받음', amount: 200000, reason: '진단서 제출' });
    const list = await store.listRecords(user);
    expect(list).toHaveLength(1);
    expect(list[0].question).toBe(QUESTION);
    expect(list[0].verdict.amount).toBe('가짜진단비 200,000원');
    expect(list[0].outcome).toMatchObject({ status: '받음', amount: 200000, reason: '진단서 제출' });
  });

  it('남의 기록은 보이지 않고, 남의 증권에 기록을 붙일 수 없다 (RLS)', async () => {
    const a = await seed();
    const b = await store.createUser();
    expect(await store.listRecords(b)).toHaveLength(0);
    await expect(store.saveRecord(b, { policyId: a.policyId, coverageTableId: a.tableId, question: 'x', verdict })).rejects.toThrow();
    await expect(store.addOutcome(b, a.recordId, { status: '받음', amount: 1, reason: null })).rejects.toThrow();
    const peek = await store.withUser(b, (c) => c.query('select count(*)::int as n from records'));
    expect(peek.rows[0].n).toBe(0);
  });

  it('요청한 사람이 없으면 아무것도 안 보인다', async () => {
    await seed();
    const r = await pool.query('select count(*)::int as n from records');
    expect(r.rows[0].n).toBe(0);
  });

  it('기록 UPDATE는 오류 (관리자도 트리거로 막힘)', async () => {
    const { user, recordId } = await seed();
    await expect(store.withUser(user, (c) => c.query("update records set verdict_kind = '보장 안 됨' where id = $1", [recordId]))).rejects.toThrow();
    await expect(admin.query("update records set verdict_kind = '보장 안 됨' where id = $1", [recordId])).rejects.toThrow('고칠 수 없습니다');
  });

  it('보장표는 앱이 지울 수 없다 (그 버전으로 받은 기록이 함께 사라지지 않게)', async () => {
    const { user, tableId } = await seed();
    await expect(store.withUser(user, (c) => c.query('delete from coverage_tables where id = $1', [tableId]))).rejects.toThrow();
    expect(await store.listRecords(user)).toHaveLength(1);
  });

  it('보장표는 새 버전으로 쌓이고 옛 버전은 그대로', async () => {
    const { user, policyId } = await seed();
    const v2 = await store.saveCoverageTable(user, policyId, table(2));
    expect(v2.version).toBe(2);
    const all = await store.listCoverageTables(user, policyId);
    expect(all.map((t) => t.version)).toEqual([1, 2]);
    expect(all[0].body.exemptions[0].body).toBe('무릎1');
    expect(all[1].body.exemptions[0].body).toBe('무릎2');
  });

  it('저장된 바이트에 질문·증권 글자가 평문으로 없다', async () => {
    await seed();
    const r = await admin.query('select question_enc, verdict_enc from records');
    const p = await admin.query('select certificate_enc from policies');
    const raw = Buffer.concat([...r.rows.flatMap((x) => [x.question_enc, x.verdict_enc]), ...p.rows.map((x) => x.certificate_enc)]).toString('utf8');
    expect(raw).not.toContain('손목');
    expect(raw).not.toContain('가짜진단비');
    expect(raw).not.toContain('가짜튼튼');
  });

  it('조항 임베딩을 저장하고 같은 약관이면 다시 읽어 쓴다', async () => {
    const v = (x: number) => Array.from({ length: 384 }, (_, i) => (i === 0 ? x : 0));
    await store.saveClauseEmbeddings('약관A', new Map([['c1', v(0.5)], ['c2', v(-0.25)]]));
    await store.saveClauseEmbeddings('약관A', new Map([['c1', v(0.9)]])); // 이미 있으면 그대로 둔다
    const got = await store.loadClauseEmbeddings('약관A');
    expect([...got.keys()].sort()).toEqual(['c1', 'c2']);
    expect(got.get('c1')![0]).toBeCloseTo(0.5);
    expect(got.get('c2')![0]).toBeCloseTo(-0.25);
    expect(got.get('c1')).toHaveLength(384);
    expect((await store.loadClauseEmbeddings('약관B')).size).toBe(0);
  });

  it('약관은 한 번만 저장되고, 증권은 주인만 읽는다', async () => {
    const { user, policyId } = await seed();
    await store.saveTerms('약관1', '다른 글'); // 이미 있으면 그대로 둔다
    expect(await store.loadTerms('약관1')).toBe('보통약관 본문');
    expect(await store.loadTerms('없는 약관')).toBeNull();
    const p = await store.getPolicy(user, policyId);
    expect(p).toMatchObject({ id: policyId, productName: cert.productName, termsKey: '약관1' });
    expect(p!.certificate).toEqual(cert);
    expect(await store.getPolicy(await store.createUser(), policyId)).toBeNull();
  });

  it('내 데이터 전부 지우기는 내 것만 지운다', async () => {
    const a = await seed();
    const b = await seed();
    await store.deleteAllMine(a.user);
    for (const t of ['users', 'policies', 'coverage_tables', 'records', 'outcomes']) {
      const n = await admin.query(`select count(*)::int as n from ${t} where ${t === 'users' ? 'id' : 'user_id'} = $1`, [a.user]);
      expect(n.rows[0].n).toBe(0);
    }
    expect(await store.listRecords(b.user)).toHaveLength(1);
  });
});
