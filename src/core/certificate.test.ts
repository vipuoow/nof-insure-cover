import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { maskPii, readCertificate } from './certificate';
import { FakeProvider } from './ai/fake';
import type { AiProvider } from './ai/provider';

const fixture = readFileSync(new URL('./__fixtures__/sample-certificate.txt', import.meta.url), 'utf8');
const application = readFileSync(new URL('./__fixtures__/application-sample.txt', import.meta.url), 'utf8').split('\\f\n');
const spyAi = (answer: string) => {
  const sent: string[] = [];
  const fake = new FakeProvider({ readCertificate: answer });
  const ai: AiProvider = { run: async (t, p) => { sent.push(p); return fake.run(t, p); } };
  return { ai, sent };
};

const goodAnswer = {
  productName: '무배당 가짜튼튼건강보험2401',
  contractDate: '2024-01-01',
  enrollments: [
    { rider: '상해수술비', amount: 500000, summary: '상해로 수술 시 1회당 지급', period: '30년만기' },
    { rider: '골절진단비(치아포함)', amount: 200000, summary: '골절 진단 시 지급', period: '30년만기' },
    { rider: '깁스치료비(갱신형)', amount: 100000, summary: '깁스 치료 시 지급', period: '3년만기' },
  ],
  exemptions: [{ body: '무릎', years: 5 }],
};

describe('maskPii', () => {
  it('개인 정보는 가리고 담보 내용은 남긴다', () => {
    const m = maskPii(fixture);
    for (const s of ['홍길동', '900101', '가짜구 가짜로', '010-0000-0000', '1234567890']) expect(m).not.toContain(s);
    expect(m).toContain('골절진단비(치아포함)');
    expect(m).toContain('1588-0000');
    expect(m).toContain('상해수술비');
    expect(m).toContain('50 만원');
    expect(m).toContain('무릎 부담보기간1: 5년');
  });

  it('칸 이름 뒤 이름: 계약자·피보험자·수익자, 쌍점 포함', () => {
    expect(maskPii('계약자 이가짜')).not.toContain('이가짜');
    expect(maskPii('계약자 : 박가짜')).not.toContain('박가짜');
    expect(maskPii('계약자: 최가짜')).not.toContain('최가짜');
    expect(maskPii('피보험자 정샘플(900101-1******)')).not.toContain('정샘플');
    expect(maskPii('수익자 강샘플')).not.toContain('강샘플');
    expect(maskPii('만기보험금수익자 윤샘플')).not.toContain('윤샘플');
  });

  it('줄 중간 주소·직업·설계사 이름', () => {
    expect(maskPii(fixture)).not.toContain('샘플구');
    expect(maskPii('가 / 12345 대구 예시구 예시로 3 ******')).not.toContain('예시로');
    expect(maskPii('상해1급 / 사무직 회사원 / x')).not.toContain('회사원');
    expect(maskPii('직업/직무 : 연구원')).not.toContain('연구원');
    expect(maskPii(fixture)).not.toContain('김설계');
    expect(maskPii('골절진단비(치아포함)')).toContain('(치아포함)');
    const q = maskPii('골절진단비(치아포함) 문의 010-1234-5678');
    expect(q).toContain('골절진단비(치아포함)');
    expect(q).toContain('[전화]');
    expect(maskPii('상해수술비 지급 10000 원')).toContain('10000 원');
    expect(maskPii('10000 만원 지급')).toContain('10000 만원');
    expect(maskPii('x / 10000 원 / y')).toContain('10000 원');
    expect(maskPii('10000 원 지급')).toContain('10000 원');
    expect(maskPii('26376 원주시 가짜길 3')).toBe('[주소]');
    const mid = maskPii('가 / 26400 원주시 흥업면 / x');
    expect(mid).not.toContain('원주시');
    expect(mid).toContain('가 / [주소] / x');
  });
});

describe('readCertificate', () => {
  it('가린 글자만 AI에 보내고 답을 검사한다', async () => {
    const { ai, sent } = spyAi(JSON.stringify(goodAnswer));
    const cert = await readCertificate([fixture], ai);
    expect(sent[0]).not.toContain('홍길동');
    expect(cert.exemptions).toEqual([{ body: '무릎', years: 5 }]);
  });

  it('담보가 비면 오류', async () => {
    const ai = new FakeProvider({ readCertificate: JSON.stringify({ ...goodAnswer, enrollments: [] }) });
    await expect(readCertificate([fixture], ai)).rejects.toThrow('가입 담보');
  });

  it('형식이 틀리면 오류', async () => {
    const ai = new FakeProvider({ readCertificate: '{"x":1}' });
    await expect(readCertificate([fixture], ai)).rejects.toThrow('AI 응답 형식 오류');
  });

  it('uses rules first and does not call AI', async () => {
    const { ai, sent } = spyAi('{}');
    const cert = await readCertificate(application, ai);
    expect(sent).toHaveLength(0);
    expect(cert.enrollments).toHaveLength(9);
    expect(cert.enrollments.filter((e) => e.insured === '모성자')).toHaveLength(2);
    expect(cert.productName).toBe('무배당샘플어린이보험(Hi0000)');
    expect(cert.contractDate).toBe('2025-03-26');
  });

  it('falls back to AI with candidate lines only', async () => {
    const { ai, sent } = spyAi(JSON.stringify(goodAnswer));
    const pages = ['▶ 골절진단비 ……… 30만원\n피보험자 김가짜\n주 소 ( 12345 ) 가짜시 샘플로 30만원\n연락 010-1234-5678 30만원\n번호 900101-1234567 5만원\n설계사 이샘플 1만원'];
    const cert = await readCertificate(pages, ai);
    expect(sent[0]).toContain('골절진단비');
    for (const w of ['김가짜', '가짜시', '010-1234', '900101', '이샘플']) expect(sent[0]).not.toContain(w);
    expect(cert.enrollments.every((e) => e.insured === '주피보험자')).toBe(true);
  });

  it('asks AI for 부담보 even when rules match, keeps rule rows', async () => {
    const { ai, sent } = spyAi(JSON.stringify(goodAnswer));
    const pages = [application[0] + '\n특정신체부위 보장제한 : 무릎 부담보기간 5년', ...application.slice(1)];
    const cert = await readCertificate(pages, ai);
    expect(sent[0]).toContain('무릎');
    expect(sent[0]).not.toContain('김가짜');
    expect(cert.enrollments).toHaveLength(9);
    expect(cert.exemptions).toEqual([{ body: '무릎', years: 5 }]);
  });

  it('C2: names known from labelled fields never reach AI, even on unlabelled lines', async () => {
    const { ai, sent } = spyAi(JSON.stringify(goodAnswer));
    await readCertificate(['피보험자 홍길동\n홍길동 상해사망 1억원\n홍길동님 위 부담보 1년\n이 름 김 가 짜\n김가짜 질병 5천만원'], ai);
    expect(sent[0]).toContain('상해사망 1억원');
    for (const w of ['홍길동', '김가짜', '김 가 짜']) expect(sent[0]).not.toContain(w);
  });

  it('throws when nothing found', async () => {
    const { ai, sent } = spyAi('{}');
    await expect(readCertificate(['아무 내용 없음'], ai)).rejects.toThrow('증권에서 가입 담보를 찾지 못했습니다');
    expect(sent).toHaveLength(0);
  });

  it('never reads health pages', async () => {
    const { ai, sent } = spyAi(JSON.stringify(goodAnswer));
    await readCertificate(['계약 전 알릴의무\n고혈압약 복용 30만원\n가짜약담보 20년납30세만기 1만원'], ai).catch(() => null);
    expect(sent.join('')).not.toContain('고혈압');
  });
});

describe('maskPii 보강', () => {
  const gone = (input: string, secret: string) => expect(maskPii(input)).not.toContain(secret);
  it('칸 이름 변형과 띄어 쓴 이름', () => {
    gone('성명 : 가나라', '가나라');
    gone('계약자명 마바사', '마바사');
    gone('피보험자명：아자차', '아자차');
    gone('수익자명 카타파', '카타파');
    gone('계약자 홍 길 순', '길 순');
    gone('계약자/피보험자 하갸녀/뎌묘뷰', '뎌묘뷰');
  });
  it('주민번호 변형', () => {
    gone('번호 8503151234567 끝', '8503151234567');
    gone('번호 850315 - 2345678 끝', '2345678');
  });
  it('하이픈 없는 휴대전화', () => {
    gone('연락 01098765432', '98765432');
    gone('연락 010 9876 5431', '5431');
    gone('연락 010.9876.5430', '5430');
  });
  it('전각 숫자', () => {
    gone('연락 ０１０-７７７７-６６６６', '6666');
    expect(maskPii('연락 ０１０－８８８８－５５５５')).toBe('연락 [전화]');
    expect(maskPii('가짜진단비Ⅱ(가짜제외) 1588-0000')).toBe('가짜진단비Ⅱ(가짜제외) 1588-0000');
  });
  it('이메일·생년월일', () => {
    expect(maskPii('메일 gaza@example.com')).toBe('메일 [이메일]');
    expect(maskPii('생년월일 1985.03.15')).toBe('생년월일 [생년월일]');
    expect(maskPii('생년월일 1985-03-15')).toContain('[생년월일]');
    expect(maskPii('생년월일 1985년 03월 15일')).toBe('생년월일 [생년월일]');
    expect(maskPii('계약일 2024-01-01')).toBe('계약일 2024-01-01');
  });
});
