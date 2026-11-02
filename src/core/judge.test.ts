import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { judge, verifyCitations, MIN_QUOTE } from './judge';
import { buildMyCoverage } from './coverage';
import { splitClauses } from './clauses';
import { FakeProvider } from './ai/fake';
import { findRelevant } from './retrieve';
import type { Certificate } from './types';

const clauses = splitClauses(readFileSync(new URL('./__fixtures__/sample-policy.txt', import.meta.url), 'utf8'), 'p1');
const idFracture = 'p1:특별약관:골절진단비(치아포함) 특별약관:1';
const textFracture = clauses.find((c) => c.id === idFracture)!.text;
const quoteFracture = textFracture.slice(0, 20);

const item = (rider: string | null, name: string, ids: string[]) => ({
  rider, name, payout: '지급', exclusions: [], waitingPeriod: null, limits: null, documents: [], sourceClauseIds: ids,
});
const cert: Certificate = {
  productName: '무배당 가짜튼튼건강보험2401',
  contractDate: '2024-01-01',
  enrollments: [
    { rider: '골절진단비(치아포함)', amount: 200000, summary: '', period: null, insured: '주피보험자' },
    { rider: '뇌출혈진단비', amount: 1000000, summary: '', period: null, insured: '주피보험자' },
  ],
  exemptions: [{ body: '무릎', years: 5 }],
};
const my = buildMyCoverage('p1', [item('골절진단비(치아포함) 특별약관', '골절진단비(치아포함)', [idFracture])], cert);

const fakeAnswer = (o: object) =>
  JSON.stringify({ items: [], amount: null, caveats: [], documents: [], ...o });

describe('verifyCitations', () => {
  it('실제 조항 안에 있는 인용만 유효', () => {
    expect(verifyCitations([{ clauseId: idFracture, quote: quoteFracture.replace(/ /g, '') }], clauses).valid).toHaveLength(1);
    expect(verifyCitations([{ clauseId: 'p1:보통약관:-:99', quote: '아무 말' }], clauses).rejected).toHaveLength(1);
    expect(verifyCitations([{ clauseId: idFracture, quote: '약관에 없는 문장입니다' }], clauses).rejected).toHaveLength(1);
  });
});

describe('judge', () => {
  it('근거가 없으면 판단 어려움 + 안내, 부담보와 미매칭 전달', async () => {
    let sent = '';
    const ai = { run: async (_k: string, p: string) => { sent = p; return fakeAnswer({ kind: '보장됨', citations: [{ clauseId: 'p1:보통약관:-:99', quote: '보장한다' }] }); } };
    const v = await judge('손목 골절', my, clauses, ai as never);
    expect(v.kind).toBe('판단 어려움');
    expect(v.rejected).toHaveLength(1);
    expect(v.caveats[0]).toBe('약관에서 근거 조항을 확인하지 못했습니다. 보험사에 확인해 보세요.');
    expect(v.disclaimer).toBe('최종 지급 여부는 보험사가 결정합니다');
    expect(v.caveats.some((c) => c.includes('뇌출혈진단비'))).toBe(true);
    expect(sent).toContain('<자료 이름="부담보">');
    expect(sent).toContain('무릎');
  });
  it('유효한 근거면 판정 유지', async () => {
    const ok = await judge('손목 골절', my, clauses, new FakeProvider({ judge: fakeAnswer({ kind: '보장됨', citations: [{ clauseId: idFracture, quote: quoteFracture }] }) }));
    expect(ok.kind).toBe('보장됨');
    expect(ok.citations).toHaveLength(1);
  });
  it('부담보가 없어도 상자는 넣는다', async () => {
    let sent = '';
    const ai = { run: async (_k: string, p: string) => { sent = p; return fakeAnswer({ kind: '조건부', citations: [] }); } };
    await judge('손목 골절', { ...my, exemptions: [] }, clauses, ai as never);
    expect(sent).toContain('<자료 이름="부담보">');
  });
  it('형식이 틀리면 오류', async () => {
    await expect(judge('x', my, clauses, new FakeProvider({ judge: fakeAnswer({ kind: '아마도', citations: [] }) }))).rejects.toThrow('형식 오류');
    await expect(judge('x', my, clauses, new FakeProvider({ judge: '아님' }))).rejects.toThrow('형식 오류');
  });

  const exc = clauses.find((c) => c.part === '보통약관' && c.isExclusion)!;
  const other = clauses.find((c) => c.rider === '상해수술비 특별약관' && !c.isExclusion)!;
  const run = (o: object, q = '손목 골절') => {
    let sent = '';
    const ai = { run: async (_k: string, p: string) => { sent = p; return fakeAnswer(o); } };
    return judge(q, my, clauses, ai as never).then((v) => ({ v, sent }));
  };

  it('너무 짧은 인용은 거부, 기준 길이 이상은 통과', () => {
    expect(MIN_QUOTE).toBe(10);
    expect(verifyCitations([{ clauseId: idFracture, quote: '진단' }], clauses).rejected).toHaveLength(1);
    expect(verifyCitations([{ clauseId: idFracture, quote: quoteFracture }], clauses).valid).toHaveLength(1);
  });
  it('가입하지 않은 특약 조항을 댄 근거는 거부', async () => {
    const { v } = await run({ kind: '보장됨', citations: [{ clauseId: other.id, quote: other.text.slice(0, 20) }] });
    expect(v.kind).toBe('판단 어려움');
    expect(v.rejected).toHaveLength(1);
  });
  it('면책 조항만 근거인 보장됨은 판단 어려움', async () => {
    const { v } = await run({ kind: '보장됨', citations: [{ clauseId: exc.id, quote: exc.text.slice(0, 20) }] });
    expect(v.kind).toBe('판단 어려움');
    expect(v.caveats[0]).toBe('약관에서 근거 조항을 확인하지 못했습니다. 보험사에 확인해 보세요.');
  });
  it('일부 근거만 거부되면 안내를 붙인다', async () => {
    const { v } = await run({ kind: '보장됨', citations: [{ clauseId: idFracture, quote: quoteFracture }, { clauseId: 'p1:보통약관:-:99', quote: '보장한다 보장한다 보장한다' }] });
    expect(v.kind).toBe('보장됨');
    expect(v.caveats).toContain('AI가 댄 근거 중 일부를 약관에서 확인하지 못해 제외했습니다.');
  });
  it('모호한 질문도 면책 조항과 부담보를 AI에 보낸다', async () => {
    const { sent } = await run({ kind: '판단 어려움', citations: [] }, '어제 좀 다쳤어요');
    expect(sent).toContain(exc.text.slice(0, 20));
    expect(sent).toContain('<자료 이름="부담보">');
  });
});

describe('judge 특약 이름 고정', () => {
  it('AI가 특약 이름을 다르게 써도 그 특약의 면책 조항이 AI에 전달된다', async () => {
    const idSurgery = 'p1:특별약관:상해수술비 특별약관:1';
    const c2: Certificate = { ...cert, enrollments: [{ rider: '상해수술비', amount: 500000, summary: '', period: null, insured: '주피보험자' }] };
    const my2 = buildMyCoverage('p1', [item('상해수술비', '상해수술비', [idSurgery])], c2); // 이름 표기가 다름
    let sent = '';
    const ai = { run: async (_k: string, p: string) => { sent = p; return fakeAnswer({ kind: '조건부', citations: [] }); } };
    await judge('보통약관 말고 수술', my2, clauses, ai as never);
    expect(sent).toContain('고의로 생긴 수술에 대하여');
  });
});

describe('judge 판정 강화', () => {
  const run = (o: object) => judge('손목 골절', my, clauses, new FakeProvider({ judge: fakeAnswer(o) }));
  const general = clauses.find((c) => c.part === '보통약관' && !c.isExclusion)!;

  it('보장표 항목의 근거가 아닌 일반 조항만 근거면 판단 어려움', async () => {
    const v = await run({ kind: '보장됨', citations: [{ clauseId: general.id, quote: general.text.slice(0, 20) }] });
    expect(v.kind).toBe('판단 어려움');
    expect(v.caveats[0]).toBe('약관에서 근거 조항을 확인하지 못했습니다. 보험사에 확인해 보세요.');
    expect(v.amount).toBeNull();
  });
  it('보장표 항목 근거면 유지, 금액은 보장표 값', async () => {
    const v = await run({ kind: '보장됨', amount: '200,000원', citations: [{ clauseId: idFracture, quote: quoteFracture }] });
    expect(v.kind).toBe('보장됨');
    expect(v.amount).toBe('골절진단비(치아포함) 200,000원');
    expect(v.caveats).not.toContain('AI가 말한 금액이 보장표와 달라 보장표 금액으로 안내합니다.');
  });
  it('AI 금액이 보장표와 다르면 보장표 금액 + 안내', async () => {
    const v = await run({ kind: '조건부', amount: '골절진단비 1,000,000원', citations: [{ clauseId: idFracture, quote: quoteFracture }] });
    expect(v.amount).toBe('골절진단비(치아포함) 200,000원');
    expect(v.caveats).toContain('AI가 말한 금액이 보장표와 달라 보장표 금액으로 안내합니다.');
  });
  it('보장 안 됨이면 금액 없음', async () => {
    const v = await run({ kind: '보장 안 됨', amount: '0원', citations: [{ clauseId: idFracture, quote: quoteFracture }] });
    expect(v.amount).toBeNull();
  });
  it('해당 항목 이름은 AI 글이 아니라 보장표 항목 이름', async () => {
    const v = await run({ kind: '보장됨', items: ['뇌출혈진단비'], citations: [{ clauseId: idFracture, quote: quoteFracture }] });
    expect(v.items).toEqual(['골절진단비(치아포함)']);
  });
});

describe('judge 공통 조항이 섞인 보장표', () => {
  // AI가 보장표를 뽑을 때 특약 항목 근거에 보통약관 조항·별표를 섞어 넣은 경우
  const sent = findRelevant('손목 골절', clauses, 8, ['골절진단비(치아포함) 특별약관']);
  const general = sent.find((c) => c.part === '보통약관' && !c.isExclusion)!;
  const annex = sent.find((c) => c.part === '별표')!;
  const mixed = buildMyCoverage('p1', [item('골절진단비(치아포함) 특별약관', '골절진단비(치아포함)', [idFracture, general.id, annex.id])], cert);
  const run = (o: object) => judge('손목 골절', mixed, clauses, new FakeProvider({ judge: fakeAnswer(o) }));

  it('보통약관 일반 조항만 근거면 판단 어려움', async () => {
    const v = await run({ kind: '보장됨', citations: [{ clauseId: general.id, quote: general.text.slice(0, 20) }] });
    expect(v.kind).toBe('판단 어려움');
    expect(v.amount).toBeNull();
  });
  it('별표만 근거면 판단 어려움', async () => {
    const v = await run({ kind: '보장됨', citations: [{ clauseId: annex.id, quote: annex.text.slice(0, 20) }] });
    expect(v.kind).toBe('판단 어려움');
  });
  it('그 특약의 "피보험자의 범위"만 근거면 판단 어려움 (누가 대상인지일 뿐 지급 근거가 아님)', async () => {
    const scope = { ...clauses.find((c) => c.id === idFracture)!, id: 'p1:특별약관:골절진단비(치아포함) 특별약관:9', article: '9', title: '피보험자의 범위', text: '이 특별약관의 피보험자는 보험증권에 기재된 사람으로 합니다.' };
    const withScope = [...clauses, scope];
    const my2 = buildMyCoverage('p1', [item('골절진단비(치아포함) 특별약관', '골절진단비(치아포함)', [idFracture, scope.id])], cert);
    const v = await judge('손목 골절', my2, withScope, new FakeProvider({ judge: fakeAnswer({ kind: '보장됨', citations: [{ clauseId: scope.id, quote: scope.text }] }) }));
    expect(v.kind).toBe('판단 어려움');
  });
  it('그 특약 조항이 근거면 유지', async () => {
    const v = await run({ kind: '보장됨', citations: [{ clauseId: idFracture, quote: quoteFracture }, { clauseId: annex.id, quote: annex.text.slice(0, 20) }] });
    expect(v.kind).toBe('보장됨');
    expect(v.amount).toBe('골절진단비(치아포함) 200,000원');
  });
});

describe('judge 의미 점수', () => {
  it('의미 점수를 주면 낱말이 안 겹치는 조항도 AI에 보낸다', async () => {
    const id = clauses.find((c) => c.title.includes('대기기간'))!.id;
    const sent: string[] = [];
    const ai = { run: async (_k: string, p: string) => { sent.push(p); return fakeAnswer({ kind: '판단 어려움', citations: [] }); } };
    await judge('손목 골절', my, clauses, ai as never);
    await judge('손목 골절', my, clauses, ai as never, new Map([[id, 1]]));
    expect(sent[0]).not.toContain(`[${id}]`);
    expect(sent[1]).toContain(`[${id}]`);
  });
});
