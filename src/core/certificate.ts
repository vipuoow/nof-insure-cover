import { z } from 'zod';
import type { Certificate } from './types';
import type { AiProvider } from './ai/provider';
import { RULES, dataBox } from './ai/prompt';
import { parseAiJson } from './ai/json';
import { foldWidth, normalize } from './text';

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

export async function readCertificate(raw: string, ai: AiProvider): Promise<Certificate> {
  const masked = maskPii(normalize(raw));
  const prompt = `${RULES}\n${SHAPE}\n${dataBox('증권', masked)}`;
  const answer = await ai.run('readCertificate', prompt);
  let parsed;
  try {
    parsed = schema.safeParse(parseAiJson(answer));
  } catch {
    throw new Error('AI 응답 형식 오류');
  }
  if (!parsed.success) throw new Error('AI 응답 형식 오류');
  if (parsed.data.enrollments.length === 0) throw new Error('증권에서 가입 담보를 찾지 못했습니다');
  return parsed.data;
}
