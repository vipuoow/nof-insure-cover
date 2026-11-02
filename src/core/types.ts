export type ClausePart = '보통약관' | '특별약관' | '별표';

export interface Clause {
  id: string; // `${policyId}:${part}:${rider ?? '-'}:${article}`
  policyId: string;
  part: ClausePart;
  rider: string | null; // 특별약관 이름('특별약관' 글자 포함, 앞 번호 제외). 보통약관·별표는 null
  article: string; // '3', '5의2', '26-1', 별표는 '별표5'
  title: string; // 괄호 안 제목, 별표는 별표 이름
  text: string; // 본문 (정리된 글자)
  isExclusion: boolean; // 제목에 '지급하지 않는' 또는 '보상하지 않는' 포함
  annexRefs: string[]; // 본문에 나온 【별표N】 → ['별표N']
}

export interface Exemption { body: string; years: number | null; } // 부담보: 부위·질병, 기간(년)
export interface Enrollment { rider: string; amount: number | null; summary: string; period: string | null; insured: string; } // insured: 피보험자 구분(역할 이름, 사람 이름 아님)
export interface Certificate { productName: string; contractDate: string | null; enrollments: Enrollment[]; exemptions: Exemption[]; }

export interface CoverageItem {
  rider: string | null; name: string; payout: string;
  exclusions: string[]; waitingPeriod: string | null; limits: string | null;
  documents: string[]; sourceClauseIds: string[]; // 최소 1개, 검증됨
}

export interface MyCoverage {
  policyId: string;
  items: (CoverageItem & { amount: number | null; enrolledAs: string | null; insured: string | null })[]; // insured: 피보험자 구분, 보통약관 공통 항목은 null
  unmatched: Enrollment[]; // 약관에서 짝을 못 찾은 증권 담보 → 운영자가 고침 (도메인 14.3)
  exemptions: Exemption[];
}

export const VERDICTS = ['보장됨', '조건부', '보장 안 됨', '판단 어려움'] as const;
export type VerdictKind = typeof VERDICTS[number];

export interface Citation { clauseId: string; quote: string; }

export interface Verdict {
  kind: VerdictKind; items: string[]; amount: string | null;
  citations: Citation[]; caveats: string[]; documents: string[];
  disclaimer: '최종 지급 여부는 보험사가 결정합니다';
}
