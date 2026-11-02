import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isHealthPage, parseAmount, pickEnrollments } from './enrollments';

const pages = readFileSync(new URL('./__fixtures__/application-sample.txt', import.meta.url), 'utf8').split('\\f\n');

describe('parseAmount', () => {
  it.each([
    ['2만2천7백16원', 22716], ['1억원', 1e8], ['2천만원', 2e7], ['1백만원', 1e6],
    ['5만원', 50000], ['50만원', 500000], ['3백만원', 3e6], ['1,000원', 1000], ['원', null],
  ])('%s → %s', (s, n) => expect(parseAmount(s)).toBe(n));
});

describe('pickEnrollments', () => {
  const r = pickEnrollments(pages);
  const by = (who: string) => r.rows.filter((e) => e.insured === who);

  it('reads rows per insured', () => {
    expect(by('주피보험자')).toHaveLength(6);
    expect(by('부양자')).toHaveLength(1);
    expect(by('모성자')).toHaveLength(2);
    expect(by('주피보험자')[2]).toEqual({ rider: '골절진단담보', amount: 300000, period: '20년납30세만기', summary: '', insured: '주피보험자' });
    expect(by('모성자')[1]).toMatchObject({ rider: '양수색전증진단담보', amount: 3e6, period: '태아납' });
  });
  it('dedupes repeated rows', () => {
    expect(r.rows).toHaveLength(9);
  });
  it('never returns personal info', () => {
    const json = JSON.stringify(r);
    for (const w of ['김가짜', '900101', '가짜시', '샘플로', '샘플직업', 'L000', '이샘플', '010-', '고혈압']) expect(json).not.toContain(w);
  });
  it('skips health pages', () => {
    expect(isHealthPage(pages[2])).toBe(true);
    expect(isHealthPage(pages[0])).toBe(false);
    expect(r.rows.some((e) => e.rider === '가짜투약담보')).toBe(false);
  });
  it('finds health page title anywhere as its own line', () => {
    expect(isHealthPage('가'.repeat(400) + '\n계약 전 알릴의무\n고혈압')).toBe(true);
    expect(isHealthPage('2. <계약전 알릴의무> 답변은 사실과 일치합니다')).toBe(false);
  });
  it('reads only titled pages when the document has them', () => {
    const r2 = pickEnrollments([pages[0], '[page 11/12]\n9. 양수색전증진단담보 태아납 3백만원 27']);
    expect(r2.rows.some((e) => e.rider === '양수색전증진단담보')).toBe(false);
  });
  it('reads all pages when no page has a title', () => {
    expect(pickEnrollments(['골절진단담보 20년납30세만기 30만원 216']).rows).toHaveLength(1);
  });
  it('ignores 상품설명서 pages (no insured marker there)', () => {
    expect(by('주피보험자').some((e) => e.rider === '양수색전증진단담보')).toBe(false);
  });
  it('reads product name and contract date', () => {
    expect(r.productName).toBe('무배당샘플어린이보험(Hi0000)');
    expect(r.contractDate).toBe('2025-03-26');
  });
});

describe('검토에서 나온 경우', () => {
  it('C1: rider never carries a name or label', () => {
    const r = pickEnrollments(['피보험자 홍길동 상해사망담보 20년납 1억원\n홍길동 질병사망담보 20년납 1억원']);
    expect(r.rows.map((e) => e.rider)).toEqual(['상해사망담보', '질병사망담보']);
    expect(JSON.stringify(r)).not.toContain('홍길동');
  });
  it('C1: insured takes role words only', () => {
    const r = pickEnrollments(['구 분 홍길동\n상해사망담보 20년납 1억원\n구 분 담보명 납기 가입금액\n구 분 종피보험자\n질병사망담보 20년납 1억원']);
    expect(r.rows.map((e) => e.insured)).toEqual(['주피보험자', '종피보험자']);
  });
  it('I1: untitled page after a titled page is read, numbered explainer rows are not', () => {
    const r = pickEnrollments(['보험증권 샘플\n상해사망담보 20년납 1억원', '질병사망담보 20년납 1억원\n9. 양수색전증진단담보 태아납 3백만원 27']);
    expect(r.rows.map((e) => e.rider)).toEqual(['상해사망담보', '질병사망담보']);
  });
  it.each([
    ['상해사망담보 20년납 100세만기 1억원', 1e8],
    ['상해사망담보 20년납30세만기 1,000 만원', 1e7],
    ['상해사망담보 20년납30세만기 1억원(정액)', 1e8],
    ['상해사망담보 ２０년납３０세만기 １억원', 1e8],
  ])('I2: reads %s', (line, amount) => {
    expect(pickEnrollments([line]).rows).toEqual([expect.objectContaining({ rider: '상해사망담보', amount })]);
  });
  it.each(['[계약전 알릴의무사항]', '계약 전 알릴의무 (피보험자: 홍길동)', '계약전 알릴의무사항 1/2', '청약서 질문사항'])('I3: health page %s', (t) => {
    expect(isHealthPage(`머리\n${t}\n고혈압`)).toBe(true);
  });
  it('I3: sentence mentioning 알릴의무 is not a health page', () => {
    expect(isHealthPage('2. <계약전 알릴의무> 답변은 사실과 일치합니다')).toBe(false);
  });
});
