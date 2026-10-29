import { describe, expect, it } from 'vitest';
import { similarities } from './embed';

describe('similarities', () => {
  it('가장 가까운 것은 1, 가장 먼 것은 0', () => {
    const s = similarities([1, 0], new Map([['a', [1, 0]], ['b', [0, 1]], ['c', [Math.SQRT1_2, Math.SQRT1_2]]]));
    expect(s.get('a')).toBe(1);
    expect(s.get('b')).toBe(0);
    expect(s.get('c')!).toBeGreaterThan(0.5);
  });
  it('후보가 하나뿐이면 0', () => {
    expect(similarities([1, 0], new Map([['a', [1, 0]]])).get('a')).toBe(0);
  });
});
