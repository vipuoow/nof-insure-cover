// 실제 약관으로 의미 점수의 효과를 점검한다.
// 지급사유·면책 조항은 항상 들어가므로, 점수로 고르는 나머지 칸(정의·세부규정 등)에 꼭 필요한 조항이 드는지를
// 가입 특약 범위 안에서 의미 점수 없이/있이 비교한다.
// 사용법: node scripts/check-semantic.mts <약관.txt> <가입 담보 이름 파일> <임베딩 저장 파일(.json, 저장소 밖)>
// 처음 한 번은 조항 수천 개를 이 컴퓨터에서 계산하느라 몇 분 걸리고, 다음부터는 저장 파일을 쓴다
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

registerHooks({
  resolve(spec, ctx, next) {
    try { return next(spec, ctx); } catch (e) {
      if (spec.startsWith('.')) return next(`${spec}.ts`, ctx);
      throw e;
    }
  },
});
const load = (p: string) => import(new URL(p, import.meta.url).href);
const { splitClauses } = (await load('../src/core/clauses.ts')) as typeof import('../src/core/clauses');
const { findRelevant } = (await load('../src/core/retrieve.ts')) as typeof import('../src/core/retrieve');
const { riderKey } = (await load('../src/core/coverage.ts')) as typeof import('../src/core/coverage');
const { embed } = (await load('../src/server/embed.ts')) as typeof import('../src/server/embed');
const { semanticScores } = (await load('../src/server/semantic.ts')) as typeof import('../src/server/semantic');

const [path, namesPath, cachePath] = process.argv.slice(2);
if (!path || !namesPath || !cachePath) { console.error('약관 파일, 가입 담보 이름 파일, 임베딩 저장 파일 경로를 넣어 주세요'); process.exit(2); }
const clauses = splitClauses(readFileSync(path, 'utf8'), 'real');
const wanted = readFileSync(namesPath, 'utf8').split('\n').map((l) => l.trim()).filter(Boolean).map(riderKey);
const riders = [...new Set(clauses.map((c) => c.rider).filter((r): r is string => r !== null && wanted.includes(riderKey(r))))];

const cache = new Map<string, number[]>(existsSync(cachePath) ? JSON.parse(readFileSync(cachePath, 'utf8')) : []);
const io = {
  embed,
  load: async () => new Map(cache),
  save: async (_k: string, v: Map<string, number[]>) => {
    for (const [k, x] of v) cache.set(k, x);
    writeFileSync(cachePath, JSON.stringify([...cache]));
  },
};

const squash = (s: string) => s.replace(/\s/g, '');
// 질문, 정답 조항의 특약 이름 일부, 제목 일부 (가입하지 않은 특약이면 건너뜀)
const cases: [string, string, string][] = [
  ['목에 혹이 있어 검사했더니 갑상선암이래요', '유사암진단비', '갑상선암'],
  ['넘어져서 다쳐 수술을 받았어요', '상해수술비', '수술'],
  ['아이가 친구 집 텔레비전을 깨뜨렸어요', '배상책임', '피보험자의범위'],
  ['윗집 물이 새서 아랫집 천장이 젖었어요', '배상책임', '누수사고'],
  ['손목에 금이 가서 부목을 댔어요', '골절부목치료비', '부목'],
  ['암 진단을 받았는데 언제 확정된 걸로 보나요', '암진단비', '암'],
];

// 점수로 고르는 칸이 몇 칸이어야 정답 조항이 들어오는지 (작을수록 좋음, 8 이하면 지금 설정에서 들어감)
const rankOf = (q: string, target: string, s?: Map<string, number>) => {
  for (let k = 1; k <= 60; k++) if (findRelevant(q, clauses, k, riders, s).some((c) => c.id === target)) return k;
  return 61;
};

let fail = 0;
for (const [q, riderPart, titlePart] of cases) {
  const target = clauses.find((c) => c.rider !== null && riders.includes(c.rider) && c.rider.includes(riderPart) && squash(c.title).includes(titlePart));
  if (!target) { console.log(`건너뜀 "${q}" (가입 특약에 ${riderPart} ${titlePart} 조항 없음)`); continue; }
  const semantic = await semanticScores(q, clauses, 'real', io);
  const a = rankOf(q, target.id), b = rankOf(q, target.id, semantic);
  const pass = b <= 8; // 지금 설정(점수로 고르는 칸 8개) 안에 들면 판정에 쓰인다
  if (!pass) fail++;
  const show = (n: number) => (n > 60 ? '60칸 밖' : `${n}칸`);
  console.log(`${pass ? 'PASS' : 'FAIL'} "${q}" → ${target.title}: 낱말만 ${show(a)} / 의미 점수 더하면 ${show(b)}`);
}
console.log(`가입 특약 ${riders.length}개, 조항 ${clauses.length}개`);
process.exit(fail ? 1 : 0);
