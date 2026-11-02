import type { Enrollment } from './types';

export type PickedEnrollment = Enrollment & { insured: string };

// 담보 줄: 담보 이름 + 납기/만기 + 가입금액. 개인 정보는 이 모양이 아니라서 아예 꺼내지 않는다
const ROW = /^(?:\d+\.\s*)?(?<rider>기본계약\S*|\S.*?(?:담보|특약|특별약관))\s+(?<period>\S*(?:만기|납|갱신)\S*)\s+(?<amt>[0-9천백십만억,]+원)(?:\s|$)/;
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

// 계약 전 알릴의무(건강 질문) 쪽은 글자를 쓰지 않는다
export const isHealthPage = (page: string) => /계약\s*전\s*알릴\s*의무|계약전알릴의무사항/.test(page.slice(0, 300));

export function pickEnrollments(pages: string[]): { productName: string | null; contractDate: string | null; rows: PickedEnrollment[] } {
  let productName: string | null = null, contractDate: string | null = null;
  const rows: PickedEnrollment[] = [];
  const seen = new Set<string>();
  for (const page of pages) {
    if (isHealthPage(page)) continue;
    let insured = '주피보험자';
    for (const line of page.split('\n').map((l) => l.trim())) {
      const name = line.match(/^(?:청 약 서|보 험 증 권) (\S+)$/);
      if (name && !productName) productName = name[1];
      const date = line.match(/(\d{4}) 년 (\d{2}) 월 (\d{2}) 일/);
      if (date && !contractDate) contractDate = `${date[1]}-${date[2]}-${date[3]}`;
      const who = line.match(/구 분 (\S+)/);
      if (who) insured = who[1];
      const m = line.match(ROW)?.groups;
      if (!m) continue;
      const key = `${insured}\u0000${m.rider}`;
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push({ rider: m.rider, amount: parseAmount(m.amt), summary: '', period: m.period, insured });
    }
  }
  return { productName, contractDate, rows };
}
