import { describe, expect, it } from 'vitest';
import { normalize, squash } from './text';

describe('text', () => {
  it('공백을 정리하고 NFC로 맞춘다', () => {
    expect(normalize('보험금을  지급　합니다  ')).toBe('보험금을 지급 합니다');
    expect(normalize('골절'.normalize('NFD'))).toBe('골절');
    expect(squash(' 골 절\n진단 ')).toBe('골절진단');
  });
});

describe('전각 숫자', () => {
  it('전각 숫자·영문은 ASCII로, 로마 숫자와 한글은 그대로', () => {
    expect(normalize('０１０ＡＢ')).toBe('010AB');
    expect(normalize('가짜진단비Ⅱ(가짜제외)')).toBe('가짜진단비Ⅱ(가짜제외)');
  });
});
