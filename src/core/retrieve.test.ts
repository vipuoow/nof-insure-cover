import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { splitClauses } from './clauses';
import { findRelevant } from './retrieve';

const fixture = readFileSync(new URL('./__fixtures__/sample-policy.txt', import.meta.url), 'utf8');
const clauses = splitClauses(fixture, 'p1');
const exclusionCount = clauses.filter((c) => c.isExclusion).length;

describe('findRelevant', () => {
  it('관련 조항, 면책 조항, 별표를 함께 돌려준다', () => {
    const r = findRelevant('계단에서 넘어져 손목 골절 진단을 받았어요', clauses);
    const ids = r.map((c) => c.id);
    expect(ids).toContain('p1:특별약관:골절진단비(치아포함) 특별약관:1');
    expect(ids).toContain('p1:별표:-:별표1');
    expect(r.filter((c) => c.isExclusion)).toHaveLength(exclusionCount);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(clauses.map((c) => c.id).filter((id) => ids.includes(id)));
  });

  it('겹치는 낱말이 없어도 면책 조항은 들어간다', () => {
    expect(findRelevant('어제 좀 다쳤어요', clauses).filter((c) => c.isExclusion)).toHaveLength(exclusionCount);
  });
});

describe('findRelevant 조사 견디기와 가입 범위', () => {
  it('조사·어미가 붙어도 앞부분으로 맞춘다', () => {
    const ids = findRelevant('손목이 골절됐어요', clauses).map((c) => c.id);
    expect(ids).toContain('p1:특별약관:골절진단비(치아포함) 특별약관:1');
  });

  it('특약 이름·제목 일치가 본문 일치보다 앞선다', () => {
    const bodyOnly = { ...clauses[0], id: 'x:본문만', title: '다른 제목', rider: null, text: '깁스치료비 안내', isExclusion: false, annexRefs: [] };
    const r = findRelevant('깁스치료비', [bodyOnly, ...clauses], 1);
    expect(r.map((c) => c.id)).toContain('p1:특별약관:깁스치료비 특별약관:1');
    expect(r.map((c) => c.id)).not.toContain('x:본문만');
  });

  it('riders를 주면 가입한 특약과 보통약관만, 면책은 범위 안에서 모두 넣는다', () => {
    const r = findRelevant('손목이 골절됐어요', clauses, 8, ['골절진단비(치아포함) 특별약관']);
    expect(r.some((c) => c.rider === '상해수술비 특별약관')).toBe(false);
    expect(r.some((c) => c.rider === '깁스치료비 특별약관')).toBe(false);
    const scopeExcl = clauses.filter((c) => c.isExclusion && (c.part === '보통약관' || c.rider === '골절진단비(치아포함) 특별약관'));
    expect(r.filter((c) => c.isExclusion).map((c) => c.id)).toEqual(scopeExcl.map((c) => c.id));
    expect(r.map((c) => c.id)).toContain('p1:별표:-:별표1');
    expect(r.map((c) => c.id)).toContain('p1:보통약관:-:3'); // 지급사유는 점수와 무관하게 포함
  });

  it('riders를 주면 가입 특약의 "피보험자의 범위"·"보장의 범위"는 낱말이 안 겹쳐도 들어간다', () => {
    const scope = (rider: string, title: string) => ({ ...clauses[0], id: `x:${rider}:${title}`, part: '특별약관' as const, rider, title, text: '본문', isExclusion: false, annexRefs: [] });
    const mine = scope('골절진단비(치아포함) 특별약관', '피보험자의 범위');
    const mine2 = scope('골절진단비(치아포함) 특별약관', '보장의 범위');
    const other = scope('상해수술비 특별약관', '피보험자의 범위');
    const ids = findRelevant('아이가 친구 집 텔레비전을 깨뜨렸어요', [...clauses, mine, mine2, other], 8, ['골절진단비(치아포함) 특별약관']).map((c) => c.id);
    expect(ids).toContain(mine.id);
    expect(ids).toContain(mine2.id);
    expect(ids).not.toContain(other.id);
  });

  it('riders를 주면 점수가 없어도 별표는 따라오지 않는다', () => {
    const r = findRelevant('어제 좀 다쳤어요', clauses, 8, ['골절진단비(치아포함) 특별약관']);
    expect(r.some((c) => c.part === '별표')).toBe(false);
  });
});

describe('findRelevant 의미 점수', () => {
  const q = '남의 물건을 망가뜨렸어요';
  const target = clauses.find((c) => c.part === '특별약관' && !c.isExclusion && c.rider !== null && !c.rider.includes('골절'))!;
  const top = (r: ReturnType<typeof findRelevant>) => r.filter((c) => !c.isExclusion && c.part !== '별표').map((c) => c.id);

  it('의미 점수가 높은 조항이 낱말이 겹치지 않아도 올라온다', () => {
    expect(top(findRelevant(q, clauses, 1))).not.toContain(target.id);
    const semantic = new Map([[target.id, 1]]);
    expect(top(findRelevant(q, clauses, 1, undefined, semantic))).toEqual([target.id]);
  });
  it('의미 점수가 없으면 지금과 같다', () => {
    const a = findRelevant('계단에서 넘어져 손목 골절 진단을 받았어요', clauses);
    const b = findRelevant('계단에서 넘어져 손목 골절 진단을 받았어요', clauses, 8, undefined, new Map());
    expect(b.map((c) => c.id)).toEqual(a.map((c) => c.id));
  });
});
