// 실제 약관으로 관련 조항 찾기를 점검한다. 사용법: node scripts/check-retrieve.mts <약관.txt 경로> <가입 담보 이름 파일 경로>
import { readFileSync } from 'node:fs';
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
const { splitClauses, UNKNOWN_RIDER: UNKNOWN } = (await load('../src/core/clauses.ts')) as typeof import('../src/core/clauses');
const { findRelevant } = (await load('../src/core/retrieve.ts')) as typeof import('../src/core/retrieve');
const { riderKey } = (await load('../src/core/coverage.ts')) as typeof import('../src/core/coverage');

const path = process.argv[2];
if (!path) { console.error('약관 파일 경로를 넣어 주세요'); process.exit(2); }
const clauses = splitClauses(readFileSync(path, 'utf8'), 'real');

// 가입 담보 이름은 저장소 밖 파일에서 읽는다 (한 줄에 하나)
const namesPath = process.argv[3];
if (!namesPath) { console.error('가입 담보 이름 파일 경로(한 줄에 하나)를 두 번째로 넣어 주세요'); process.exit(2); }
const wanted = readFileSync(namesPath, 'utf8').split('\n').map((l) => l.trim()).filter(Boolean).map(riderKey);
const riders = [...new Set(clauses.map((c) => c.rider).filter((r): r is string => r !== null && wanted.includes(riderKey(r))))];
console.log(`가입 특약 ${riders.length}개 (입력 ${wanted.length}개)`);

const isPayout = (c: { title: string }) => c.title.replace(/\s/g, '').includes('지급사유');
const inScope = (c: (typeof clauses)[number]) => c.part === '보통약관' || (c.rider !== null && riders.includes(c.rider));
const must = clauses.filter((c) => inScope(c) && (isPayout(c) || c.isExclusion));
let fail = 0;
for (const q of ['계단에서 넘어져서 손목이 골절됐어요', '갑상선암 진단을 받았어요', '자전거 타다가 남의 차를 긁었어요']) {
  const rs = findRelevant(q, clauses, 8, riders);
  const ids = new Set(rs.map((c) => c.id));
  const clean = rs.every((c) => c.part === '별표' || (c.rider !== UNKNOWN && inScope(c)));
  const complete = must.every((c) => ids.has(c.id));
  const pass = clean && complete;
  if (!pass) fail++;
  const payRiders = [...new Set(rs.filter((c) => c.part === '특별약관' && isPayout(c)).map((c) => c.rider))];
  console.log(`${pass ? 'PASS' : 'FAIL'} "${q}" -> ${rs.length}개 조항, 글자 ${rs.reduce((n, c) => n + c.text.length, 0)}자`);
  console.log(`  범위 밖 특약·(주인 미상) 없음: ${clean} / 범위 안 지급사유·면책 모두 포함: ${complete} / 별표: ${rs.filter((c) => c.part === '별표').map((c) => c.article).join(',') || '없음'} / 지급사유가 들어간 가입 특약 ${payRiders.length}개`);
}
process.exit(fail ? 1 : 0);
