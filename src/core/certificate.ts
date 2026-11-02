import { z } from 'zod';
import type { Certificate } from './types';
import type { AiProvider } from './ai/provider';
import { RULES, dataBox } from './ai/prompt';
import { parseAiJson } from './ai/json';
import { foldWidth, normalize } from './text';
import { isHealthPage, pickEnrollments } from './enrollments';

const NAME = '(?:[가-힣]{2,4}(?![가-힣])|[가-힣](?: [가-힣]){1,3}(?![가-힣]))'; // 홍길동, 홍 길 동
const ROLE = '(?:계약자명|피보험자명|수익자명|계약자|피보험자|수익자|성명)';

// 개인 정보를 가린다. 담보 내용과 대표번호(1588-0100 등)는 그대로 둔다.
export function maskPii(text: string): string {
  return foldWidth(text)
    .split('\n')
    .map((line) => {
      if (/^\d{5}\s(?!\s*만?\s*원(?![가-힣])).+$/.test(line)) return '[주소]';
      let l = line
        .replace(/(^|[\s/])\d{5}\s+(?!만?\s*원(?![가-힣]))[가-힣].*?(?= \/ |$)/g, '$1[주소]') // 줄 중간 주소
        .replace(/(상해\d+급 \/ )[^/]+?(?= \/|$)/g, '$1[직업]')
        .replace(/(직업\/직무|직업|직무)(\s*[:：]?\s*)[^/\s][^/]*?(?=\s*\/|$)/g, '$1$2[직업]')
        .replace(/(?<!\d)\d{6}\s*-\s*[\d*]{7}/g, '[주민번호]')
        .replace(/(?<!\d)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])[1-4]\d{6}(?!\d)/g, '[주민번호]') // 하이픈 없는 주민번호
        .replace(/0\d{1,2}-\d{3,4}-\d{4}/g, '[전화]')
        .replace(/(?<!\d)01[016789][ .-]?\d{3,4}[ .-]?\d{4}(?!\d)/g, '[전화]') // 하이픈 없는 휴대전화
        .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[이메일]')
        .replace(new RegExp(`(${ROLE}(?:/${ROLE})+)(\\s*[:：]?\\s*)${NAME}(?:/${NAME})*`, 'g'), '$1$2[이름]') // 계약자/피보험자 홍길동/김가짜
        .replace(new RegExp(`(${ROLE})(\\s*[:：]?\\s*)${NAME}`, 'g'), '$1$2[이름]');
      if (l.includes('생년월일')) l = l.replace(/\d{4}\s*(?:[.\-/]\s*\d{1,2}\s*[.\-/]\s*\d{1,2}|년\s*\d{1,2}\s*월\s*\d{1,2}\s*일)/g, '[생년월일]');
      // 설계사 이름: 괄호 이름 바로 뒤에 전화가 올 때만
      l = l.replace(/\(([가-힣]{2,4})\)(?=\s*\[전화\])/g, '([이름])');
      if (l.includes('자동이체사항')) l = l.replace(/\d[\d*]*/g, '[계좌]');
      return l;
    })
    .join('\n');
}

const schema = z.object({
  productName: z.string(),
  contractDate: z.string().nullable(),
  enrollments: z.array(
    z.object({
      rider: z.string(),
      amount: z.number().nullable(),
      summary: z.string(),
      period: z.string().nullable(),
    }),
  ),
  exemptions: z.array(z.object({ body: z.string(), years: z.number().nullable() })),
});

const SHAPE =
  '증권에서 가입 담보 목록을 읽어 다음 JSON으로 답하세요: ' +
  '{"productName":string,"contractDate":string|null,' +
  '"enrollments":[{"rider":string,"amount":number|null(원 단위),"summary":string,"period":string|null}],' +
  '"exemptions":[{"body":string,"years":number|null}]}';

// 증권 글은 가리지 않고 고른다: 규칙으로 담보 줄만 꺼내고, 규칙이 못 읽는 양식만 "후보 줄"을 AI에 보낸다
const AMOUNT = /\d[\d,]*\s*[천백십만억]*\s*원/;
const EXEMPT = /부담보|보장\s*제한/;
const PII_LINE = [
  /\d{6}\s*-\s*[\d*]{7}/, /(?<!\d)\d{13}(?!\d)/, /(?<!\d)0\d{1,2}[ .-]?\d{3,4}[ .-]?\d{4}(?!\d)/, /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/,
  /\(\s*\d{5}\s*\)|(?:^|\s)\d{5}\s+[가-힣]/, new RegExp(`${ROLE}|주\\s*소|직업|설계사|계약번호|대리점|수\\s*익\\s*자|이\\s*름`),
];
const MAX_LINES = 300;

// 칸 이름(계약자·피보험자·이 름·성명 등) 뒤에 나온 이름과 "( 홍길동님 )"을 모아 둔다. 이름표 없는 줄에서도 지우기 위해서
function knownNames(lines: string[]): RegExp[] {
  const names = new Set<string>();
  const labelled = new RegExp(`(?:${ROLE}|이\\s*름)\\s*[:：]?\\s*(${NAME})`, 'g');
  for (const l of lines) {
    for (const m of l.matchAll(labelled)) names.add(m[1].replace(/\s/g, ''));
    for (const m of l.matchAll(/\(\s*([가-힣]{2,4})님\s*\)/g)) names.add(m[1]);
  }
  // "홍길동"과 "홍 길 동" 둘 다 지운다
  return [...names].map((n) => new RegExp([...n].join('\\s*'), 'g'));
}

function candidateLines(pages: string[], pick: RegExp): string {
  const lines = pages.flatMap((p) => foldWidth(normalize(p)).split('\n')).map((l) => l.trim());
  const names = knownNames(lines);
  return lines
    .filter((l) => pick.test(l) && !PII_LINE.some((r) => r.test(l)))
    .map((l) => names.reduce((t, r) => t.replace(r, '[이름]'), maskPii(l)))
    .slice(0, MAX_LINES)
    .join('\n');
}

async function askAi(lines: string, ai: AiProvider) {
  const answer = await ai.run('readCertificate', `${RULES}\n${SHAPE}\n${dataBox('증권', lines)}`);
  let parsed;
  try {
    parsed = schema.safeParse(parseAiJson(answer));
  } catch {
    throw new Error('AI 응답 형식 오류');
  }
  if (!parsed.success) throw new Error('AI 응답 형식 오류');
  return parsed.data;
}

export async function readCertificate(pages: string[], ai: AiProvider): Promise<Certificate> {
  const readable = pages.filter((p) => !isHealthPage(p));
  const picked = pickEnrollments(readable);
  if (picked.rows.length > 0) {
    const hasExemption = readable.some((p) => EXEMPT.test(p));
    const exemptions = hasExemption ? (await askAi(candidateLines(readable, EXEMPT), ai)).exemptions : [];
    return { productName: picked.productName ?? '', contractDate: picked.contractDate, enrollments: picked.rows, exemptions };
  }
  const lines = candidateLines(readable, new RegExp(`${AMOUNT.source}|${EXEMPT.source}`));
  if (!lines) throw new Error('증권에서 가입 담보를 찾지 못했습니다');
  const data = await askAi(lines, ai);
  if (data.enrollments.length === 0) throw new Error('증권에서 가입 담보를 찾지 못했습니다');
  return { ...data, enrollments: data.enrollments.map((e) => ({ ...e, insured: '주피보험자' })) };
}
