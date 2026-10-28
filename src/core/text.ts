// 전각 숫자·영문(０-９, Ａ-Ｚ, ａ-ｚ)만 ASCII로 바꾼다. 한글과 Ⅱ 같은 로마 숫자는 건드리지 않는다.
export function foldWidth(s: string): string {
  return s.replace(/[\uFF10-\uFF19\uFF21-\uFF3A\uFF41-\uFF5A\uFF0D\uFF0E]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
}

// 글자 정리: 한글을 NFC로 맞추고 줄마다 공백을 정리한다.
export function normalize(s: string): string {
  return foldWidth(s)
    .normalize('NFC')
    .split('\n')
    .map((line) => line.replace(/[ \t　]+/g, ' ').trimEnd())
    .join('\n');
}

// 비교용: 정리 후 모든 공백 제거
export function squash(s: string): string {
  return normalize(s).replace(/\s+/g, '');
}
