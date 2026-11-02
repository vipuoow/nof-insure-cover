// 계약일에 팔던 약관 개정판을 고른다. 날짜는 'YYYY-MM-DD'라 글자 비교로 충분하다
export function pickTermsVersion<T extends { from: string; to: string | null }>(versions: T[], contractDate: string): T | null {
  const onSale = versions.filter((v) => v.from <= contractDate && (v.to === null || contractDate <= v.to));
  return onSale.reduce<T | null>((best, v) => (best === null || v.from > best.from ? v : best), null);
}
