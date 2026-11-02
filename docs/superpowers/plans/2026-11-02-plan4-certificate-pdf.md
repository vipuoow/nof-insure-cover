# 계획 4: 증권 PDF 처리 (담보 줄만 꺼내기)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 잠긴 증권·청약서 PDF를 서버에서 열고, 개인 정보는 아예 꺼내지 않은 채 "피보험자별 담보 줄"만 뽑아 보장표 만들기로 넘긴다.

**Architecture:** PDF → 쪽별 글자(`src/server/pdf.ts`) → 규칙으로 담보 줄만 고르기(`src/core/enrollments.ts`, AI 없음) → 규칙이 못 읽은 양식만 "담보 후보 줄"을 AI에 보냄(`readCertificate`) → 피보험자 구분이 붙은 `Certificate` → 기존 보장표 흐름. 지금의 "가리기(`maskPii`)"는 실제 청약서에서 이름·주소·직업·계약번호를 놓쳤으므로(HANDOFF "청약서 실험") 증권 글을 AI에 보내는 통로에서 뺀다.

**Tech Stack:** TypeScript, vitest, zod, `pdfjs-dist`(새 의존성, Apache-2.0, 무료)

**Spec:** `docs/superpowers/specs/2026-10-28-nof-insure-cover-design.md` (4.2 증권, 10장 보안), `docs/superpowers/specs/2026-10-29-algo-domain-story.md` (14.3), `docs/HANDOFF.md` "청약서 실험 (2026-11-02)"

## Global Constraints

- 실제 증권·청약서는 저장소 밖에서만 쓴다. 시험용 자료는 지어낸 이름·번호로 만든다.
- PDF 비밀번호(생년월일 6자리)는 저장·기록(로그)·오류 메시지에 넣지 않는다.
- "계약 전 알릴의무" 쪽은 글자를 꺼내지 않는다(건강 정보). 그 쪽은 결과·AI·로그 어디에도 가지 않는다.
- 결과(`Certificate`)에는 담보 이름·납기/만기·가입금액·피보험자 구분(역할 이름: "주피보험자", "부양자", "모성자" 등)만 담는다. 사람 이름·주민번호·주소·직업·계약번호·설계사 정보는 없다.
- 비용 0원. 새 의존성은 `pdfjs-dist` 하나.
- 등록 때 사용자에게 담보 확인을 묻지 않는다(도메인 14.3). 못 읽은 담보는 `unmatched`로 남겨 운영자가 고친다.
- 이번에 하지 않는 것: 사진 글자 인식, QR 읽기, 메일 받기, 화면. (계획 5 이후)

## Review Focus

1. **같은 담보가 여러 번 나옴** — 청약서 표와 상품설명서("8. 중증화상/부식진단담보 …")에 같은 담보가 또 나온다. 사람이 기대하는 것: 한 번만. → Task 2 `dedupes repeated rows` 시험.
2. **금액 단위가 섞임** — "2만2천7백16원", "1억원", "1백만원", "5천만원". → Task 2 `parseAmount` 시험.
3. **비밀번호가 없거나 틀림** — 사용자가 생년월일을 잘못 넣음. 기대: "비밀번호가 맞지 않아요" 오류, 비밀번호는 오류 글에 없음. → Task 1 시험.
4. **글자가 없는 PDF(스캔본)** — 기대: 따로 알아볼 수 있는 오류(`NO_TEXT`), 앱이 멈추지 않음. → Task 1 시험.
5. **규칙이 한 줄도 못 찾는 다른 보험사 양식** — 기대: AI 보조로 넘어가되 AI에는 담보 후보 줄만 감. 후보 줄에 이름이 섞여 있어도 가지 않음. → Task 3 시험.

---

### Task 1: 잠긴 PDF 열기와 쪽별 글자

**Files:**
- Create: `src/server/pdf.ts`
- Create: `src/server/__fixtures__/locked-sample.pdf` (지어낸 내용 3쪽, 비밀번호 `900101`), `src/server/__fixtures__/scan-sample.pdf` (글자 없는 그림 1쪽)
- Create: `scripts/make-pdf-fixtures.swift` (위 두 파일을 만든 방법. 맥 PDFKit으로 한 번만 실행)
- Test: `src/server/pdf.test.ts`
- Modify: `package.json` (`pdfjs-dist` 추가)

**Interfaces:**
- Produces: `openPdf(bytes: Uint8Array, password?: string): Promise<string[]>` — 쪽마다 정리 전 글자. 실패하면 `PdfError`를 던진다. `class PdfError extends Error { code: 'NEED_PASSWORD' | 'WRONG_PASSWORD' | 'NO_TEXT' | 'BROKEN' }`

- [ ] **Step 1: 시험 쓰기** — `opens with password and returns pages` (3쪽, 1쪽에 "청 약 서" 포함) / `NEED_PASSWORD without password` / `WRONG_PASSWORD and message has no password` (`err.message`에 `'123456'` 없음) / `NO_TEXT for scanned pdf` / `BROKEN for non-pdf bytes`
- [ ] **Step 2: 실패 확인** — `npx vitest run src/server/pdf.test.ts` → FAIL (`openPdf` 없음)
- [ ] **Step 3: 만들기** — `pdfjs-dist/legacy/build/pdf.mjs`의 `getDocument({ data, password })`. 비밀번호 오류는 `PasswordException`의 `code`(1=필요, 2=틀림)로 나눈다. 모든 쪽 글자 합이 공백 빼고 20자 미만이면 `NO_TEXT`. 줄 바꿈은 글자 조각의 `hasEOL`로 넣는다(규칙 파서가 줄 단위로 읽음).
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS
- [ ] **Step 5: 커밋**

### Task 2: 규칙으로 담보 줄만 고르기

**Files:**
- Create: `src/core/enrollments.ts`
- Create: `src/core/__fixtures__/application-sample.txt` (실험한 청약서와 같은 모양, 이름·번호는 지어냄: 주피보험자 담보 5줄, "구 분 부양자" 1줄, "구 분 모성자" 2줄, 상품설명서 쪽에 같은 담보 "8. …담보 …" 반복, "계약 전 알릴의무" 쪽에 지어낸 병력 문장 "고혈압약 복용", 이름 "김가짜", 주민번호 "900101-2******", 주소 "가짜시 샘플로", 직업 "샘플직업", 계약번호 "L000-00000000", 설계사 "이샘플")
- Test: `src/core/enrollments.test.ts`

**Interfaces:**
- Consumes: Task 1의 쪽 배열(`string[]`)
- Produces:
  - `parseAmount(s: string): number | null` — "2만2천7백16원" → 22716, "1억원" → 100000000, "30만원" → 300000, 못 읽으면 null
  - `pickEnrollments(pages: string[]): { productName: string | null; contractDate: string | null; rows: Enrollment[] }` — `Enrollment`에 `insured`가 붙은 것(Task 3)
  - `isHealthPage(page: string): boolean` — "계약 전 알릴의무" 또는 "계약전알릴의무사항" 제목 쪽

- [ ] **Step 1: 시험 쓰기**
  - `parseAmount` 표: `'2만2천7백16원'→22716`, `'1억원'→1e8`, `'2천만원'→2e7`, `'1백만원'→1e6`, `'5만원'→50000`, `'50만원'→500000`, `'원'→null`
  - `reads rows per insured`: 주피보험자 5, 부양자 1, 모성자 2, 각 줄 `{ rider, amount, period, insured }` (`period`는 "20년납30세만기", "태아납" 그대로)
  - `dedupes repeated rows`: 상품설명서 쪽의 같은 담보는 늘어나지 않음(총 8)
  - `never returns personal info`: `JSON.stringify(결과)`에 `김가짜`, `900101`, `가짜시`, `샘플직업`, `L000`, `이샘플`, `고혈압` 모두 없음
  - `skips health pages`: 알릴의무 쪽에 담보 모양 줄을 넣어도 결과에 없음
  - `reads product name and contract date`: `'무배당샘플어린이보험(Hi0000)'`, `'2025-03-26'`
- [ ] **Step 2: 실패 확인** — `npx vitest run src/core/enrollments.test.ts` → FAIL
- [ ] **Step 3: 만들기** — 줄 규칙(실험에서 86줄을 개인 정보 0건으로 읽은 것):
  ```ts
  const ROW = /^(?:\d+\.\s*)?(?<rider>\S.*?(?:담보|특약|특별약관))\s+(?<period>\S*(?:만기|납|갱신)\S*)\s+(?<amt>[0-9천백십만억,]+원)(?:\s|$)/;
  ```
  피보험자 구분은 `/구 분 (\S+)/`가 나오면 바꾸고, 처음은 `'주피보험자'`. 상품명은 `/^청 약 서 (\S+)$/` 또는 `/^보 험 증 권 (\S+)$/`의 첫 값. 계약일은 첫 `/(\d{4}) 년 (\d{2}) 월 (\d{2}) 일/`. 같은 `(insured, rider)`는 처음 것만. `summary`는 `''`.
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS
- [ ] **Step 5: 커밋**

### Task 3: 증권 읽기를 규칙 먼저로 바꾸기

**Files:**
- Modify: `src/core/types.ts:16` (`Enrollment`에 `insured: string`)
- Modify: `src/core/certificate.ts` (`readCertificate`)
- Modify: `src/core/coverage.ts:72-84` (`buildMyCoverage`가 `insured`를 항목에 실음)
- Test: `src/core/certificate.test.ts`, `src/core/coverage.test.ts`

**Interfaces:**
- Consumes: `pickEnrollments`, `isHealthPage` (Task 2)
- Produces:
  - `readCertificate(pages: string[], ai: AiProvider): Promise<Certificate>` — 인자가 글자 하나에서 쪽 배열로 바뀜
  - `MyCoverage['items'][number]`에 `insured: string | null` (보통약관 공통 항목은 null)
  - `MyCoverage['unmatched']`의 각 담보도 `insured`를 가짐

- [ ] **Step 1: 시험 쓰기**
  - `uses rules first and does not call AI` — `application-sample.txt`를 쪽으로 나눠 넣으면 가짜 AI 호출 0번, 담보 8개
  - `falls back to AI with candidate lines only` — 규칙에 안 맞는 양식(예: `"▶ 골절진단비 ……… 30만원"`, 이름 줄 `"피보험자 김가짜"`, 주소 줄 섞음)일 때 AI에 간 글에 `원` 금액이 있는 줄만 있고 `김가짜`·주소·주민번호 모양·전화 모양 없음. AI 답의 각 담보에는 `insured: '주피보험자'`
  - `throws when nothing found` — 후보 줄도 없으면 `'증권에서 가입 담보를 찾지 못했습니다'`
  - `buildMyCoverage keeps insured` — 같은 특약을 두 사람이 가입하면 항목이 사람마다 따로
- [ ] **Step 2: 실패 확인** — `npx vitest run src/core` → 새 시험 FAIL
- [ ] **Step 3: 만들기** — 알릴의무 쪽을 빼고 `pickEnrollments`. `rows`가 비면 후보 줄 = 금액(`/[0-9천백십만억,]+원/`)이 있고 `PII` 모양(주민번호·전화·이메일·`/\d{5}\s/` 우편번호)이 없는 줄만, 최대 300줄을 `dataBox`로 보낸다. 지금 SHAPE에 `insured`는 넣지 않고 응답 뒤에 `'주피보험자'`를 붙인다. `maskPii`는 질문 가리기(`flow.ask`)에만 남긴다.
- [ ] **Step 4: 통과 확인** — `npx vitest run src` → 전체 PASS, `npx tsc --noEmit` → 오류 없음
- [ ] **Step 5: 커밋**

### Task 4: 계약일로 약관 개정판 고르기

**Files:**
- Create: `src/core/terms-version.ts`
- Test: `src/core/terms-version.test.ts`

**Interfaces:**
- Produces: `pickTermsVersion<T extends { from: string; to: string | null }>(versions: T[], contractDate: string): T | null` — `from ≤ 계약일 ≤ to`(to가 null이면 지금 판매 중). 여럿이면 `from`이 가장 늦은 것.

- [ ] **Step 1: 시험 쓰기** — 공시실에서 본 모양: `[{from:'2025-01-01',to:'2025-03-31'},{from:'2025-01-10',to:'2025-03-31'},{from:'2025-04-01',to:null}]`에서 `'2025-03-26'` → `from '2025-01-10'` / `'2024-12-31'` → null / `'2026-11-02'` → `to null` 판
- [ ] **Step 2: 실패 확인 → Step 3: 만들기 → Step 4: 통과 확인** — `npx vitest run src/core/terms-version.test.ts`
- [ ] **Step 5: 커밋**

### Task 5: 등록 흐름에 PDF 연결

**Files:**
- Modify: `src/server/flow.ts` (`registerPolicy`)
- Test: `tests/db/flow.db.test.ts`

**Interfaces:**
- Consumes: `openPdf` (Task 1), `readCertificate(pages, ai)` (Task 3)
- Produces: `registerPolicy(userId, input: { certificate: { pdf: Uint8Array; password?: string } | { pages: string[] }; termsText: string })` — 돌려주는 값은 그대로. `PdfError`는 그대로 위로 던진다(화면이 code로 안내).

- [ ] **Step 1: 시험 쓰기** — `registers from locked pdf` (`locked-sample.pdf` + `900101`, 보장표 저장됨) / `wrong password stores nothing` (`policies`·`coverage_tables` 0행) / 기존 시험은 `{ pages: [...] }`로 바꿔 그대로 통과
- [ ] **Step 2: 실패 확인** — `npm run db:up && npm run test:db` → 새 시험 FAIL
- [ ] **Step 3: 만들기** — `pdf`가 있으면 `openPdf` → 쪽 배열, 아니면 `pages`. 나머지 흐름은 그대로.
- [ ] **Step 4: 통과 확인** — `npm run test:db`, `npm test`, `npx tsc --noEmit`, `npm run lint`, `npm run secrets:scan` 모두 통과
- [ ] **Step 5: 실제 청약서로 확인(저장소 밖)** — 스크래치 폴더에서 `openPdf` + `pickEnrollments`만 돌려 사람별 담보 수(실험 때 79/1/6)와 결과에 개인 정보 0건 확인. 결과 숫자만 HANDOFF에 적는다.
- [ ] **Step 6: 커밋**

## 마지막

- 전체 검토 1회(가장 성능 좋은 모델), 고칠 것 고치기, HANDOFF 갱신(계획 4 행, 남은 숙제: 사진 글자 인식, QR, 메일 받기, 피보험자별 판정 화면), PR.
