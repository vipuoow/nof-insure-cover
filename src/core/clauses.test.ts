import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { splitClauses } from './clauses';

const fixture = readFileSync(new URL('./__fixtures__/sample-policy.txt', import.meta.url), 'utf8');

describe('splitClauses', () => {
  it('약관을 조항으로 나눈다', () => {
    const c = splitClauses(fixture, 'p1');
    expect(c.map((x) => x.id)).toEqual([
      'p1:보통약관:-:3', 'p1:보통약관:-:5', 'p1:보통약관:-:5의2',
      'p1:특별약관:상해수술비 특별약관:1', 'p1:특별약관:상해수술비 특별약관:2',
      'p1:특별약관:골절진단비(치아포함) 특별약관:1', 'p1:특별약관:깁스치료비 특별약관:1',
      'p1:별표:-:별표1']);
    expect(c.filter((x) => x.isExclusion).map((x) => x.id)).toEqual(['p1:보통약관:-:5', 'p1:특별약관:상해수술비 특별약관:2']);
    expect(c[5].annexRefs).toEqual(['별표1']);
    expect(c.every((x) => !/^\S$/m.test(x.text))).toBe(true);
    expect(splitClauses('', 'p1')).toEqual([]);
  });

  it('깁스 조항 본문이 붙는다', () => {
    const c = splitClauses(fixture, 'p1');
    expect(c[6].text).toContain('깁스치료를 받은 경우');
  });

  it('목차 머리글과 장 제목은 대기열에 쌓지 않는다', () => {
    const c = splitClauses(fixture, 'p1');
    expect(c.every((x) => !x.id.includes('가짜') && !x.id.includes('장'))).toBe(true);
    expect(c.every((x) => x.part !== '특별약관' || x.rider !== null)).toBe(true);
  });

  it('참조가 붙은 별표 줄은 조항을 열지 않고 앞 조항 본문에 붙는다', () => {
    const c = splitClauses(fixture, 'p1');
    expect(c.filter((x) => x.part === '별표')).toHaveLength(1);
    expect(c[5].text).toContain('【별표1】골절 분류표 참조');
    expect(c[5].annexRefs).toEqual(['별표1']);
  });

  it('별표 안의 조 모양 줄은 별표 본문이다', () => {
    const c = splitClauses(fixture, 'p1');
    const annex = c[c.length - 1];
    expect(annex.part).toBe('별표');
    expect(annex.text).toContain('1. (보험금의 지급사유)');
    expect(annex.text).toContain('표에 없는 골절은 제외합니다.');
  });

  it('묶음 제목 머리글(4)은 하위(4-1) 앞에서 빠지고, 머리글 없는 1조는 버린다', () => {
    const raw = ['보통약관', '1. (목적)', '목적입니다.', '특별약관',
      '4 교통상해', '특별약관', '4-1 운전자 교통상해 특별약관', '1. (보험금의 지급사유)', '운전자 본문',
      '1. (보험금의 지급사유)', '주인 모를 본문'].join('\n');
    const c = splitClauses(raw, 'p');
    expect(c.map((x) => x.id)).toEqual([
      'p:보통약관:-:1', 'p:특별약관:운전자 교통상해 특별약관:1', 'p:특별약관:(주인 미상):1']);
    expect(c[2].text).toBe('주인 모를 본문');
  });

  it('머리글 없는 조도 보존하고 제외 조항 표시를 유지한다', () => {
    const raw = ['보통약관', '1. (목적)', '목적입니다.', '특별약관',
      '2. (보험금을 지급하지 않는 사유)', '【별표3】표 참조 해당 없음'].join('\n');
    const c = splitClauses(raw, 'p');
    expect(c[1].rider).toBe('(주인 미상)');
    expect(c[1].isExclusion).toBe(true);
  });

  it('같은 id가 또 나오면 #2, #3을 붙인다', () => {
    const raw = ['보통약관', '1. (목적)', 'a', '1. (목적)', 'b', '1. (목적)', 'c'].join('\n');
    expect(splitClauses(raw, 'p').map((x) => x.id)).toEqual(['p:보통약관:-:1', 'p:보통약관:-:1#2', 'p:보통약관:-:1#3']);
  });
});
