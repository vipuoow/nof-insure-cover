import type { Enrollment } from './types';
import { foldWidth } from './text';

// 담보 줄: 담보 이름 + 납기/만기 + 가입금액. 개인 정보는 이 모양이 아니라서 아예 꺼내지 않는다
// 납기·만기는 한두 낱말("20년납30세만기", "20년납 100세만기"), 금액은 숫자와 단위 사이 띄어쓰기·뒤 괄호 허용
const ROW = /^(\d+\.\s*)?(기본계약\S*|\S.*?(?:담보|특약|특별약관))\s+(\S*(?:만기|납|갱신)\S*(?:\s+\S*(?:만기|갱신)\S*)?)\s+(\d[\d천백십만억,]*(?:\s[천백십만억][\d천백십만억,]*)?원)(?=\s|$|\()/;
// 피보험자 구분은 정해 둔 역할 낱말만 받는다 (사람 이름·표 머리 낱말이 들어오지 않게)
const ROLE = /^(?:주피보험자|종피보험자|피보험자\d*|부양자|모성자|자녀\d*|배우자|태아)$/;

// 담보 이름은 괄호 밖 마지막 낱말만 쓴다 ("피보험자 홍길동 상해사망담보" → "상해사망담보")
function lastWord(s: string): string {
  let depth = 0, cut = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '(') depth++;
    else if (s[i] === ')') depth = Math.max(0, depth - 1);
    else if (depth === 0 && /\s/.test(s[i])) cut = i + 1;
  }
  return s.slice(cut);
}
const UNIT: Record<string, number> = { 십: 10, 백: 100, 천: 1000 };

// "2만2천7백16원" → 22716, "1억원" → 100000000
export function parseAmount(s: string): number | null {
  const t = s.replace(/[,\s]|원$/g, '');
  if (!/^[0-9천백십만억]+$/.test(t) || !/\d/.test(t)) return null;
  let total = 0, section = 0;
  for (const [, digits, unit] of t.matchAll(/(\d+)?([억만천백십])?/g)) {
    if (!digits && !unit) continue;
    const n = digits ? Number(digits) : 1;
    if (unit === '억' || unit === '만') {
      total += (section + (digits ? n : 0)) * (unit === '억' ? 1e8 : 1e4);
      section = 0;
    } else section += unit ? n * UNIT[unit] : n;
  }
  return total + section;
}

// 계약 전 알릴의무(건강 질문) 쪽은 글자를 쓰지 않는다. 제목이 한 줄로 서 있는 쪽 (PDF 도구마다 글 순서가 달라 위치는 보지 않음)
// 제목 앞뒤의 괄호, 뒤의 짧은 괄호 꼬리·쪽 번호는 허용, 문장 속 낱말은 아님
export const isHealthPage = (page: string) =>
  /^\s*[[(<【]?\s*(?:계약\s*전\s*알릴\s*의무(?:\s*사항)?|청약서?\s*질문\s*사항|고지\s*사항)\s*[\])>】]?\s*(?:\([^)]{0,40}\)|\d+\s*\/\s*\d+)?\s*$/m.test(page);
// 상품설명서 쪽은 담보를 다시 늘어놓지만 피보험자 구분이 없어 담보를 읽지 않는다
const isExplainerPage = (page: string) => /^\s*상품\s*설명서\s*$/m.test(page);
const TITLE = /^\s*(?:청 약 서|보 험 증 권|보험증권)(?:\s|$)/m;

export function pickEnrollments(pages: string[]): { productName: string | null; contractDate: string | null; rows: Enrollment[] } {
  let productName: string | null = null, contractDate: string | null = null;
  const rows: Enrollment[] = [];
  const seen = new Set<string>();
  const readable = pages.filter((p) => !isHealthPage(p) && !isExplainerPage(p));
  // 청약서·증권 제목이 나온 쪽부터 읽는다. 제목 없는 뒤쪽은 이어 읽되, 번호 붙은 줄("8. …담보")은
  // 설명서의 되풀이라 건너뛴다 (설명서 제목은 그림이라 글자로 안 나오기도 함). 제목이 없는 양식이면 모두 읽는다
  let reading = !readable.some((p) => TITLE.test(p));
  let insured = '주피보험자';
  for (const page of readable) {
    const titled = TITLE.test(page);
    if (titled) { reading = true; insured = '주피보험자'; }
    if (!reading) continue;
    for (const line of page.split('\n').map((l) => foldWidth(l).trim())) {
      const name = line.match(/^(?:청 약 서|보 험 증 권) (\S+)$/);
      if (name && !productName) productName = name[1];
      const date = line.match(/(\d{4}) 년 (\d{2}) 월 (\d{2}) 일/);
      if (date && !contractDate) contractDate = `${date[1]}-${date[2]}-${date[3]}`;
      const who = line.match(/구 분 (\S+)/);
      if (who && ROLE.test(who[1])) insured = who[1];
      const m = line.match(ROW);
      if (!m) continue;
      const [, numbered, full, period, amt] = m;
      if (numbered && !titled) continue;
      const rider = lastWord(full);
      const key = `${insured}\u0000${rider}`;
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push({ rider, amount: parseAmount(amt), summary: '', period, insured });
    }
  }
  return { productName, contractDate, rows };
}
