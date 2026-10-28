// 실제 약관 파일로 조항 나누기를 점검한다. 사용법: node scripts/check-policy.mts <약관.txt 경로>
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

// src 안의 확장자 없는 가져오기를 .ts로 풀어 준다
registerHooks({
  resolve(spec, ctx, next) {
    try { return next(spec, ctx); } catch (e) {
      if (spec.startsWith('.')) return next(`${spec}.ts`, ctx);
      throw e;
    }
  },
});
const mod = new URL('../src/core/clauses.ts', import.meta.url).href;
const { splitClauses } = (await import(mod)) as typeof import('../src/core/clauses');

const path = process.argv[2];
if (!path) { console.error('약관 파일 경로를 넣어 주세요'); process.exit(2); }
const clauses = splitClauses(readFileSync(path, 'utf8'), 'real');

const common = clauses.filter((c) => c.part === '보통약관').length;
const special = clauses.filter((c) => c.part === '특별약관');
const riderNull = special.filter((c) => c.rider === null).length;
const gol = clauses.filter((c) => c.rider?.includes('골절진단비(치아포함)'));
const gol1 = gol.find((c) => c.article === '1');
const five1 = clauses.find((c) => c.rider?.includes('5대골절진단비') && c.article === '1');

console.log(`전체 ${clauses.length}개 / 보통약관 ${common} / 특별약관 ${special.length} / 별표 ${clauses.filter((c) => c.part === '별표').length}`);
console.log(`특약 수 ${new Set(special.map((c) => c.rider)).size}`);
console.log(`골절진단비(치아포함) 조항: ${gol.map((c) => `${c.article}.${c.title}`).join(' | ')}`);
console.log(`  1조 annexRefs: ${JSON.stringify(gol1?.annexRefs)}`);
console.log(`5대골절진단비 1조 annexRefs: ${JSON.stringify(five1?.annexRefs)}`);

const ids = clauses.map((c) => c.id);
console.log(`중복 id ${ids.length - new Set(ids).size}개`);

console.log(`(주인 미상) 조항 ${clauses.filter((c) => c.rider === '(주인 미상)').length}개 (참고용)`);

const checks: [string, boolean][] = [
  ['중복 id 0개', ids.length === new Set(ids).size],
  ['보통약관 조항 40개 이상', common >= 40],
  ['rider가 null인 특별약관 조항 0개', riderNull === 0],
  ['골절진단비(치아포함) 조항 정확히 5개', gol.length === 5],
  ['골절진단비(치아포함) 1조 annexRefs에 별표5', !!gol1?.annexRefs.includes('별표5')],
  ['5대골절진단비 1조 annexRefs에 별표4', !!five1?.annexRefs.includes('별표4')],
];
for (const [name, ok] of checks) console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`);
process.exit(checks.every(([, ok]) => ok) ? 0 : 1);
