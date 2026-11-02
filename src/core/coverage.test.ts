import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildMyCoverage, extractCoverages, riderKey, selectForExtraction } from './coverage';
import { splitClauses, UNKNOWN_RIDER } from './clauses';
import { FakeProvider } from './ai/fake';
import type { Certificate } from './types';

const clauses = splitClauses(readFileSync(new URL('./__fixtures__/sample-policy.txt', import.meta.url), 'utf8'), 'p1');

const item = (rider: string | null, name: string, ids: string[]) => ({
  rider, name, payout: '지급', exclusions: [], waitingPeriod: null, limits: null, documents: [], sourceClauseIds: ids,
});
const answer = [
  item(null, '상해', ['p1:보통약관:-:3']),
  item('상해수술비 특별약관', '상해수술비', ['p1:특별약관:상해수술비 특별약관:1']),
  item('골절진단비(치아포함) 특별약관', '골절진단비(치아포함)', ['p1:특별약관:골절진단비(치아포함) 특별약관:1']),
  item(null, '없는 근거', ['p1:보통약관:-:99']),
];
const cert: Certificate = {
  productName: '무배당 가짜튼튼건강보험2401',
  contractDate: '2024-01-01',
  enrollments: [
    { rider: '상해수술비', amount: 500000, summary: '', period: null, insured: '주피보험자' },
    { rider: '골절진단비(치아포함)', amount: 200000, summary: '', period: null, insured: '주피보험자' },
    { rider: '깁스치료비(갱신형)', amount: 100000, summary: '', period: null, insured: '주피보험자' },
    { rider: '뇌출혈진단비', amount: 1000000, summary: '', period: null, insured: '주피보험자' },
  ],
  exemptions: [{ body: '무릎', years: 5 }],
};

describe('coverage', () => {
  it('근거 없는 항목은 버리고 내 보장표를 만든다', async () => {
    const r = await extractCoverages(clauses, new FakeProvider({ extractCoverages: JSON.stringify(answer) }), cert);
    expect(r.items).toHaveLength(3);
    expect(r.dropped).toBe(1);
    expect(riderKey('깁스치료비(갱신형)')).toBe(riderKey('깁스치료비 특별약관'));
    const my = buildMyCoverage('p1', r.items, cert);
    expect(my.items).toHaveLength(3);
    expect(my.items.find((i) => i.rider === null)?.enrolledAs).toBeNull();
    expect(my.items.find((i) => i.name.includes('골절'))?.amount).toBe(200000);
    expect(my.unmatched.map((e) => e.rider)).toEqual(['깁스치료비(갱신형)', '뇌출혈진단비']);
    expect(my.exemptions).toEqual([{ body: '무릎', years: 5 }]);
  });

  it('주인 미상 조항 항목은 증권과 짝짓지 않는다', () => {
    const c = { ...cert, enrollments: [
      { rider: '(주인 미상)', amount: 1, summary: '', period: null, insured: '주피보험자' },
      { rider: '주인 미상', amount: 2, summary: '', period: null, insured: '주피보험자' },
    ] };
    const my = buildMyCoverage('p1', [item('(주인 미상)', 'x', ['a'])], c);
    expect(my.items).toHaveLength(0);
    expect(my.unmatched.map((e) => e.rider)).toEqual(['(주인 미상)', '주인 미상']);
  });

  it('같은 특약의 항목은 모두 붙인다', () => {
    const two = [item('골절진단비(치아포함) 특별약관', 'a', ['x']), item('골절진단비(치아포함) 특별약관', 'b', ['y'])];
    const my = buildMyCoverage('p1', two, cert);
    expect(my.items.map((i) => i.amount)).toEqual([200000, 200000]);
  });

  it('buildMyCoverage keeps insured', () => {
    const c: Certificate = { ...cert, enrollments: [
      { rider: '골절진단비(치아포함)', amount: 200000, summary: '', period: null, insured: '주피보험자' },
      { rider: '골절진단비(치아포함)', amount: 100000, summary: '', period: null, insured: '부양자' },
      { rider: '없는특약', amount: 1, summary: '', period: null, insured: '모성자' },
    ] };
    const my = buildMyCoverage('p1', [item('골절진단비(치아포함) 특별약관', 'a', ['x']), item(null, '공통', ['y'])], c);
    expect(my.items.map((i) => [i.insured, i.amount])).toEqual([[null, null], ['주피보험자', 200000], ['부양자', 100000]]);
    expect(my.unmatched).toEqual([expect.objectContaining({ rider: '없는특약', insured: '모성자' })]);
  });

  // 상해수술비를 뺀 증권
  const cert2: Certificate = { ...cert, enrollments: cert.enrollments.filter((e) => e.rider !== '상해수술비') };

  it('가입한 특약·보통약관·참조 별표만 고른다', () => {
    const sel = selectForExtraction(clauses, cert2);
    expect(sel.some((c) => c.part === '보통약관')).toBe(true);
    expect(sel.some((c) => c.rider === '골절진단비(치아포함) 특별약관')).toBe(true);
    expect(sel.some((c) => c.rider === '깁스치료비 특별약관')).toBe(true);
    expect(sel.some((c) => c.id === 'p1:별표:-:별표1')).toBe(true);
    expect(sel.some((c) => c.rider === UNKNOWN_RIDER)).toBe(false);
    expect(sel.some((c) => c.rider === '상해수술비 특별약관')).toBe(false);
    expect(new Set(sel.map((c) => c.id)).size).toBe(sel.length);
  });

  it('cert가 있으면 가입 안 한 특약은 AI에 보내지 않고, 안 보낸 조항 근거는 dropped', async () => {
    let sent = '';
    const ai = { run: async (_k: string, p: string) => { sent = p; return JSON.stringify(answer); } };
    const r = await extractCoverages(clauses, ai as never, cert2);
    expect(sent).not.toContain('p1:특별약관:상해수술비 특별약관:1');
    expect(sent).toContain('p1:특별약관:골절진단비(치아포함) 특별약관:1');
    expect(r.items.map((i) => i.name)).toEqual(['상해', '골절진단비(치아포함)']);
    expect(r.dropped).toBe(2);
  });

  it('형식이 틀리면 오류', async () => {
    await expect(extractCoverages(clauses, new FakeProvider({ extractCoverages: '아님' }), cert)).rejects.toThrow('형식 오류');
  });
});

describe('특약 이름 고정', () => {
  const idSurgery = 'p1:특별약관:상해수술비 특별약관:1';
  const idFracture = 'p1:특별약관:골절진단비(치아포함) 특별약관:1';
  it('AI가 다르게 쓴 특약 이름은 근거 조항의 이름으로 덮어쓴다', async () => {
    const ai = new FakeProvider({ extractCoverages: JSON.stringify([item('골절진단비(치아포함)', '골절', [idFracture])]) });
    const r = await extractCoverages(clauses, ai, cert);
    expect(r.items[0].rider).toBe('골절진단비(치아포함) 특별약관');
  });
  it('서로 다른 특약의 조항을 섞은 항목은 버린다', async () => {
    const ai = new FakeProvider({ extractCoverages: JSON.stringify([item('상해수술비 특별약관', '섞임', [idSurgery, idFracture])]) });
    const r = await extractCoverages(clauses, ai, cert);
    expect(r.items).toHaveLength(0);
    expect(r.dropped).toBe(1);
  });
});

describe('특약 근거 없는 특약 항목', () => {
  const idGeneral = 'p1:보통약관:-:3';
  it('AI가 특약이라 썼는데 보통약관만 인용하면 버린다', async () => {
    const r = await extractCoverages(clauses, new FakeProvider({ extractCoverages: JSON.stringify([item('골절진단비', '골절', [idGeneral])]) }), cert);
    expect(r.items).toHaveLength(0);
    expect(r.dropped).toBe(1);
  });
  it('rider가 null이고 보통약관만 인용하면 보통약관 항목으로 둔다', async () => {
    const r = await extractCoverages(clauses, new FakeProvider({ extractCoverages: JSON.stringify([item(null, '상해', [idGeneral])]) }), cert);
    expect(r.items).toHaveLength(1);
    expect(r.items[0].rider).toBeNull();
  });
});
