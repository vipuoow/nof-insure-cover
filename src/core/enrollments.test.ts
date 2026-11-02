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
  it('reads product name and contract date', () => {
    expect(r.productName).toBe('무배당샘플어린이보험(Hi0000)');
    expect(r.contractDate).toBe('2025-03-26');
  });
});
