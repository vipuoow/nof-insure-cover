# 계획 3: 질문 → 판정 전체 흐름

> 진행 방식: 절약 모드 — 직접 만들고 끝에 전체 검토 1회. 사용자 승인 2026-10-30 ("커밋하고 진행해줘").
> 증권 PDF 작업(비밀번호, 글자 뽑기, QR 약관 받기, 허용 목록 방식 개인 정보 가리기)과 화면은 이번에 하지 않는다. **시험 참여자 초대 전 필수.**

**Spec:** `docs/superpowers/specs/2026-10-28-nof-insure-cover-design.md`
**앞 계획:** `docs/superpowers/plans/2026-10-29-plan2-judge-storage-search.md` (계획 2, 완료)

## Global Constraints

- 계획 1·2의 모든 규칙 유지 (판정 4종, 고정 안내문, 근거 검증, 자료 상자, RLS, 고칠 수 없는 기록, 앱 암호화, 실제 자료는 저장소 밖).
- 입력은 글자로 받는다(증권 글자, 약관 글자). PDF에서 글자를 뽑는 일은 뒤로 미룬다.
- 비용 0원. 새 의존성 없음.

## Task 1: 약관 열쇠와 저장

- `termsKey(raw)`: 정리한 약관 글자(`normalize`)의 sha256 앞 16자리. 약관이 개정되면 열쇠가 바뀌어 조항 뜻을 새로 계산한다.
- `db/schema.sql`: `terms(terms_key text pk, body text)` — 공개 약관 글, 사용자 정보 없음, 앱은 select·insert만. `policies.terms_key`(→ `terms`, 필수).
- `store`: `saveTerms(key, body)`(이미 있으면 그대로), `loadTerms(key)`, `savePolicy`에 `termsKey`, `getPolicy(userId, policyId)`(주인만, 없으면 null).
- 시험(DB): 약관 저장·재사용, 남의 증권은 `getPolicy`가 null.

## Task 2: 범위 조항은 항상 판정에 넣기

- `findRelevant`: 가입 범위가 있으면 제목이 "보험금의 지급사유"뿐 아니라 "피보험자의 범위", "보장의 범위"인 조항도 점수와 무관하게 넣는다.
- 시험: 낱말이 안 겹쳐도 가입 특약의 "피보험자의 범위"가 들어간다 / 가입 안 한 특약의 것은 안 들어간다.
- 실제 약관 점검(`scripts/check-semantic.mts`)에서 "아이가 친구 집 텔레비전을 깨뜨렸어요" PASS.

## Task 3: 조항 뜻은 등록 때 미리, 질문 때는 메모리에서

- `semantic.ts`: `ensureVectors(clauses, key, io)`(없는 조항만 계산·저장, 전체 반환)를 떼어 내고 `semanticScores`가 이를 쓴다.
- 흐름 모듈이 약관별 `{ 조항, 뜻 정보 }`를 메모리에 담아 둔다(최대 20개 약관, 넘치면 가장 오래된 것부터 버림).
- 시험: 등록 때 조항 뜻이 계산·저장되고, 질문 때는 조항 뜻을 다시 계산하지 않는다(질문 1개만 계산).

## Task 4: 흐름 연결 (`src/server/flow.ts`)

- `extractCoverages`의 증권(`cert`)을 필수로 바꾼다 (증권 없이 부르면 미가입 특약 별표가 섞일 수 있음).
- `judge`가 의미 점수(`semantic`)를 받아 `findRelevant`에 넘긴다.
- `registerPolicy(userId, { certificateText, termsText })`: 증권 읽기(개인 정보 가리기) → 약관 저장·조항 나누기 → 보장표 만들기(가입 특약만) → 증권·보장표 저장 → 조항 뜻 미리 계산. 돌려주는 값: `policyId`, `coverageTableId`, 보장표.
- `ask(userId, policyId, question)`: 내 증권 확인(남의 것이면 오류) → 최신 보장표 → 조항·뜻(메모리) → 의미 점수 → 판정 → 기록 저장. 돌려주는 값: `recordId`, 판정.
- 시험(DB, 가짜 AI·가짜 임베딩): 등록 → 질문 → 기록 목록에 판정이 남음 / 남의 증권으로 질문하면 오류이고 기록 없음 / 판정 근거 검증이 흐름 안에서도 작동(근거 없는 보장됨 → 판단 어려움).

## 마지막

- 전체 검토 1회(가장 성능 좋은 모델), 고칠 것 고치기, HANDOFF 갱신, PR.
