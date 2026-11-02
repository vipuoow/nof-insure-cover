import type { Enrollment } from './types';


// 담보 줄: 담보 이름 + 납기/만기 + 가입금액. 개인 정보는 이 모양이 아니라서 아예 꺼내지 않는다
const ROW = /^(?:\d+\.\s*)?(기본계약\S*|\S.*?(?:담보|특약|특별약관))\s+(\S*(?:만기|납|갱신)\S*)\s+([0-9천백십만억,]+원)(?:\s|$)/;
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
export const isHealthPage = (page: string) => /^\s*(?:계약\s*전\s*알릴\s*의무(?:\s*사항)?)\s*$/m.test(page);
// 상품설명서 쪽은 담보를 다시 늘어놓지만 피보험자 구분이 없어 담보를 읽지 않는다
const isExplainerPage = (page: string) => /^\s*상품\s*설명서\s*$/m.test(page);
const TITLE = /^\s*(?:청 약 서|보 험 증 권|보험증권)(?:\s|$)/m;

export function pickEnrollments(pages: string[]): { productName: string | null; contractDate: string | null; rows: Enrollment[] } {
  let productName: string | null = null, contractDate: string | null = null;
  const rows: Enrollment[] = [];
  const seen = new Set<string>();
  const readable = pages.filter((p) => !isHealthPage(p) && !isExplainerPage(p));
  // 청약서·증권 제목이 있는 쪽만 읽는다 (설명서 쪽은 제목이 그림이라 글자로 안 나오기도 함). 제목이 없는 양식이면 모두 읽는다
  const titled = readable.filter((p) => TITLE.test(p));
  for (const page of titled.length > 0 ? titled : readable) {
    let insured = '주피보험자';
    for (const line of page.split('\n').map((l) => l.trim())) {
      const name = line.match(/^(?:청 약 서|보 험 증 권) (\S+)$/);
      if (name && !productName) productName = name[1];
      const date = line.match(/(\d{4}) 년 (\d{2}) 월 (\d{2}) 일/);
      if (date && !contractDate) contractDate = `${date[1]}-${date[2]}-${date[3]}`;
      const who = line.match(/구 분 (\S+)/);
      if (who) insured = who[1];
      const m = line.match(ROW);
      if (!m) continue;
      const [, rider, period, amt] = m;
      const key = `${insured}\u0000${rider}`;
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push({ rider, amount: parseAmount(amt), summary: '', period, insured });
    }
  }
  return { productName, contractDate, rows };
}
