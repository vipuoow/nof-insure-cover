import { describe, expect, it } from 'vitest';
import type { Clause } from '../core/types';
import { ensureVectors, semanticScores } from './semantic';

const clause = (id: string, title: string): Clause => ({
  id, policyId: 'p', part: '보통약관', rider: null, article: id, title, text: `${title} 본문`, isExclusion: false, annexRefs: [],
});
const clauses = [clause('a', '배상책임'), clause('b', '골절'), clause('c', '암')];

// 가짜 임베딩: 글자에 '배상'이 있으면 [1,0], 아니면 [0,1]. 질문은 '남의'가 있으면 [1,0]
function fakeIo(saved = new Map<string, number[]>()) {
  const calls: { texts: string[]; kind: string }[] = [];
  return {
    calls, saved,
    io: {
      embed: async (texts: string[], kind: 'query' | 'passage') => {
        calls.push({ texts, kind });
        return texts.map((t) => ((kind === 'query' ? t.includes('남의') : t.includes('배상')) ? [1, 0] : [0, 1]));
      },
      load: async () => new Map(saved),
      save: async (_key: string, v: Map<string, number[]>) => { for (const [k, x] of v) saved.set(k, x); },
    },
  };
}

describe('semanticScores', () => {
  it('질문과 뜻이 가까운 조항이 1, 먼 조항이 0', async () => {
    const { io } = fakeIo();
    const s = await semanticScores('남의 차를 긁었어요', clauses, '약관', io);
    expect(s.get('a')).toBe(1);
    expect(s.get('b')).toBe(0);
    expect(s.get('c')).toBe(0);
  });

  it('처음엔 조항을 계산해 저장하고, 다음엔 저장된 것을 쓴다', async () => {
    const f = fakeIo();
    await semanticScores('남의 차를 긁었어요', clauses, '약관', f.io);
    expect(f.calls.filter((c) => c.kind === 'passage').flatMap((c) => c.texts)).toHaveLength(3);
    expect([...f.saved.keys()].sort()).toEqual(['a', 'b', 'c']);
    f.calls.length = 0;
    await semanticScores('넘어졌어요', clauses, '약관', f.io);
    expect(f.calls.filter((c) => c.kind === 'passage')).toHaveLength(0);
    expect(f.calls).toEqual([{ texts: ['넘어졌어요'], kind: 'query' }]);
  });

  it('조항은 제목과 본문을 함께 넣고, 한 번에 많이 보내지 않는다', async () => {
    const many = Array.from({ length: 70 }, (_, i) => clause(`k${i}`, `제목${i}`));
    const f = fakeIo();
    await semanticScores('질문', many, '약관', f.io);
    const passes = f.calls.filter((c) => c.kind === 'passage');
    expect(passes.every((c) => c.texts.length <= 32)).toBe(true);
    expect(passes.flatMap((c) => c.texts)).toHaveLength(70);
    expect(passes[0].texts[0]).toBe('제목0\n제목0 본문');
  });

  it('ensureVectors는 없는 조항만 계산하고 전체 뜻 정보를 돌려준다', async () => {
    const f = fakeIo(new Map([['a', [9, 9]]]));
    const v = await ensureVectors(clauses, '약관', f.io);
    expect([...v.keys()].sort()).toEqual(['a', 'b', 'c']);
    expect(v.get('a')).toEqual([9, 9]);
    expect(f.calls.flatMap((c) => c.texts)).toHaveLength(2);
  });
});
