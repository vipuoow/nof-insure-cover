import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { Certificate, MyCoverage, Verdict } from '../core/types';
import { decrypt, encrypt } from './crypto';

export type OutcomeStatus = '받음' | '못 받음' | '미청구';
export interface Outcome { status: OutcomeStatus; amount: number | null; reason: string | null; }
interface NewPolicy { productName: string; certificate: Certificate; termsKey: string; }
export interface RecordView { id: string; question: string; verdict: Verdict; createdAt: Date; outcome: Outcome | null; }

// 모든 조회는 이 사람으로 한정된다 (트랜잭션 안에서 app.user_id → DB의 행 단위 접근 제한)
export function createStore(pool: Pool, key: Buffer) {
  const enc = (v: unknown) => encrypt(typeof v === 'string' ? v : JSON.stringify(v), key);
  const dec = (b: Buffer) => decrypt(b, key);

  async function withUser<T>(userId: string, fn: (c: PoolClient) => Promise<T>): Promise<T> {
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query("select set_config('app.user_id', $1, true)", [userId]);
      const out = await fn(c);
      await c.query('commit');
      return out;
    } catch (e) {
      await c.query('rollback');
      throw e;
    } finally {
      c.release();
    }
  }

  async function insertPolicy(c: PoolClient, userId: string, p: NewPolicy): Promise<string> {
    const r = await c.query(
      'insert into policies (user_id, product_name, terms_key, certificate_enc) values ($1, $2, $3, $4) returning id',
      [userId, p.productName, p.termsKey, enc(p.certificate)]);
    return r.rows[0].id;
  }

  async function insertTable(c: PoolClient, userId: string, policyId: string, body: MyCoverage): Promise<{ id: string; version: number }> {
    await c.query('select pg_advisory_xact_lock(hashtext($1))', [policyId]); // 같은 증권 동시 저장 줄 세우기
    const r = await c.query(
      `insert into coverage_tables (policy_id, user_id, version, body_enc)
       values ($1, $2, (select coalesce(max(version), 0) + 1 from coverage_tables where policy_id = $1), $3)
       returning id, version`,
      [policyId, userId, enc(body)]);
    return r.rows[0];
  }

  return {
    withUser,

    async createUser(): Promise<string> {
      const id = randomUUID();
      await withUser(id, (c) => c.query('insert into users (id) values ($1)', [id]));
      return id;
    },

    // 약관 원문은 공개 글이라 사용자 구분 없이 한 번만 저장한다. 이미 있으면 그대로 둔다
    async saveTerms(termsKey: string, body: string): Promise<void> {
      await pool.query('insert into terms (terms_key, body) values ($1, $2) on conflict do nothing', [termsKey, body]);
    },

    async loadTerms(termsKey: string): Promise<string | null> {
      const r = await pool.query('select body from terms where terms_key = $1', [termsKey]);
      return r.rows[0]?.body ?? null;
    },

    async savePolicy(userId: string, p: NewPolicy): Promise<string> {
      return withUser(userId, (c) => insertPolicy(c, userId, p));
    },

    // 증권과 첫 보장표를 한 번에 저장한다 (보장표 없는 증권이 남지 않게)
    async savePolicyWithTable(userId: string, p: NewPolicy, body: MyCoverage): Promise<{ policyId: string; coverageTableId: string }> {
      return withUser(userId, async (c) => {
        const policyId = await insertPolicy(c, userId, p);
        const t = await insertTable(c, userId, policyId, body);
        return { policyId, coverageTableId: t.id };
      });
    },

    // 주인이 아니면 null (행 단위 접근 제한)
    async getPolicy(userId: string, policyId: string): Promise<{ id: string; productName: string; termsKey: string; certificate: Certificate } | null> {
      const r = await withUser(userId, (c) => c.query(
        'select id, product_name, terms_key, certificate_enc from policies where id = $1', [policyId]));
      const x = r.rows[0];
      return x ? { id: x.id, productName: x.product_name, termsKey: x.terms_key, certificate: JSON.parse(dec(x.certificate_enc)) } : null;
    },

    // 보장표는 고치지 않고 다음 버전 번호로 새로 쌓는다
    async saveCoverageTable(userId: string, policyId: string, body: MyCoverage): Promise<{ id: string; version: number }> {
      return withUser(userId, (c) => insertTable(c, userId, policyId, body));
    },

    async listCoverageTables(userId: string, policyId: string): Promise<{ id: string; version: number; body: MyCoverage }[]> {
      const r = await withUser(userId, (c) => c.query(
        'select id, version, body_enc from coverage_tables where policy_id = $1 order by version', [policyId]));
      return r.rows.map((x) => ({ id: x.id, version: x.version, body: JSON.parse(dec(x.body_enc)) }));
    },

    async saveRecord(userId: string, r: { policyId: string; coverageTableId: string; question: string; verdict: Verdict }): Promise<string> {
      const q = await withUser(userId, (c) => c.query(
        `insert into records (user_id, policy_id, coverage_table_id, question_enc, verdict_enc, verdict_kind)
         values ($1, $2, $3, $4, $5, $6) returning id`,
        [userId, r.policyId, r.coverageTableId, enc(r.question), enc(r.verdict), r.verdict.kind]));
      return q.rows[0].id;
    },

    // 결과는 여러 번 남길 수 있고 마지막 것이 현재
    async addOutcome(userId: string, recordId: string, o: Outcome): Promise<string> {
      const q = await withUser(userId, (c) => c.query(
        'insert into outcomes (record_id, user_id, status, amount, reason_enc) values ($1, $2, $3, $4, $5) returning id',
        [recordId, userId, o.status, o.amount, o.reason === null ? null : enc(o.reason)]));
      return q.rows[0].id;
    },

    async listRecords(userId: string): Promise<RecordView[]> {
      const r = await withUser(userId, (c) => c.query(
        `select r.id, r.question_enc, r.verdict_enc, r.created_at, o.status, o.amount, o.reason_enc
         from records r
         left join lateral (select * from outcomes where record_id = r.id order by created_at desc, id desc limit 1) o on true
         order by r.created_at desc`));
      return r.rows.map((x) => ({
        id: x.id,
        question: dec(x.question_enc),
        verdict: JSON.parse(dec(x.verdict_enc)),
        createdAt: x.created_at,
        outcome: x.status === null ? null : { status: x.status, amount: x.amount, reason: x.reason_enc === null ? null : dec(x.reason_enc) },
      }));
    },

    // 약관 조항 임베딩은 공개 약관 글이라 사용자 구분 없이 재사용한다. 이미 있는 조항은 그대로 둔다(고치지 않음)
    async saveClauseEmbeddings(policyKey: string, vectors: Map<string, number[]>): Promise<void> {
      if (vectors.size === 0) return;
      await pool.query(
        `insert into clause_embeddings (policy_key, clause_id, embedding)
         select $1, id, e::vector from unnest($2::text[], $3::text[]) as t(id, e)
         on conflict do nothing`,
        [policyKey, [...vectors.keys()], [...vectors.values()].map((v) => JSON.stringify(v))]);
    },

    async loadClauseEmbeddings(policyKey: string): Promise<Map<string, number[]>> {
      const r = await pool.query('select clause_id, embedding::text as e from clause_embeddings where policy_key = $1', [policyKey]);
      return new Map(r.rows.map((x) => [x.clause_id, JSON.parse(x.e) as number[]]));
    },

    // 사용자는 언제든 자기 데이터를 전부 지울 수 있다 (설계 문서 7장)
    async deleteAllMine(userId: string): Promise<void> {
      await withUser(userId, (c) => c.query('delete from users where id = $1', [userId]));
    },
  };
}
