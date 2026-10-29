import { pipeline, type FeatureExtractionPipeline } from '@huggingface/transformers';

// 무료 다국어 문장 임베딩 모델을 이 컴퓨터에서 돌린다 (처음 한 번 내려받음, 384차원)
const MODEL = 'Xenova/multilingual-e5-small';
let extractor: Promise<FeatureExtractionPipeline> | null = null;

// e5 모델은 질문에 'query: ', 조항에 'passage: '를 붙여야 제대로 비교된다
export async function embed(texts: string[], kind: 'query' | 'passage'): Promise<number[][]> {
  // pipeline의 겹친 타입이 너무 복잡해 tsc가 멈추므로 쓰는 모양만 적어 둔다
  const load = pipeline as unknown as (task: 'feature-extraction', model: string, opts: { dtype: 'q8' }) => Promise<FeatureExtractionPipeline>;
  extractor ??= load('feature-extraction', MODEL, { dtype: 'q8' });
  const out = await (await extractor)(texts.map((t) => `${kind}: ${t}`), { pooling: 'mean', normalize: true });
  return out.tolist() as number[][];
}

// 길이 1로 맞춘 벡터끼리의 내적 = 코사인 유사도. 후보 안에서 0~1로 다시 펼쳐 낱말 점수와 섞기 쉽게 한다
export function similarities(query: number[], passages: Map<string, number[]>): Map<string, number> {
  const raw = [...passages].map(([id, v]) => [id, v.reduce((s, x, i) => s + x * query[i], 0)] as const);
  const vals = raw.map(([, s]) => s);
  const lo = Math.min(...vals), hi = Math.max(...vals);
  return new Map(raw.map(([id, s]) => [id, hi > lo ? (s - lo) / (hi - lo) : 0]));
}
