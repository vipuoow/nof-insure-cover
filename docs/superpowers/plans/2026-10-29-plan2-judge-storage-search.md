# 계획 2: 판정 강화 · 저장과 기록 · 의미 검색

> 진행 방식: 절약 모드(superpowers:executing-plans) — 직접 만들고 끝에 전체 검토 1회. 사용자 승인 2026-10-29.
> 증권 PDF 작업(비밀번호 풀기, QR 약관 받기, 허용 목록 방식 개인 정보 가리기)은 뒤로 미룬다. **시험 참여자 초대 전 필수.**

**Spec:** `docs/superpowers/specs/2026-10-28-nof-insure-cover-design.md` (4.4, 4.6, 6, 7, 10.2)
**앞 계획:** `docs/superpowers/plans/2026-10-28-coverage-core-engine.md` (계획 1, 완료)

## Global Constraints

- 계획 1의 모든 규칙 유지 (판정 4종, 고정 안내문, 근거 없으면 판단 어려움, 자료 상자, 로그에 내용 금지, 실제 자료는 저장소 밖).
- 기록은 고칠 수 없다(UPDATE 금지). 사용자는 자기 기록을 지울 수 있다(설계 7장 4).
- 모든 조회는 "요청한 사람이 주인인가"를 서버에서 확인 + PostgreSQL 행 단위 접근 제한(RLS) (설계 10.2-1).
- 증권·건강 관련 내용은 앱에서 한 번 더 암호화(AES-256-GCM), 키는 환경 변수 `DATA_KEY`에만 (설계 10.2-3).
- 개발용 DB는 이 Mac의 Docker. 접속 정보는 개발 전용 값만 저장소에 둔다(운영 비밀값 아님).
- 비용 0원. 새 의존성은 무료·오픈소스만.

## Task 1: AI 답 읽기 튼튼하게

- `src/core/ai/json.ts`: `parseAiJson(text: string): unknown` — 앞뒤 공백과 ```json … ``` 울타리를 벗기고 JSON.parse. 실패하면 `Error('AI 응답 형식 오류')`.
- `certificate.ts`, `coverage.ts`, `judge.ts`가 `JSON.parse` 대신 `parseAiJson`을 쓴다.
- `ClaudeCodeProvider`: 답 파일이 생겼는데 `parseAiJson`으로 읽히지 않고, 다음 확인 때도 내용이 같으면(다 쓴 파일) 바로 `Error('AI 답이 JSON 형식이 아닙니다')`. 쓰는 중(내용이 바뀌는 중)이면 계속 기다린다.
- 시험: 울타리 답 읽힘 / 울타리 안이 깨진 JSON이면 형식 오류 / 다 쓴 비JSON 답은 30분 기다리지 않고 바로 오류.

## Task 2: 판정 강화

- `보장됨`·`조건부`는 유효 근거 중 하나 이상이 **내 보장표 항목의 근거 조항**(`my.items[].sourceClauseIds`)이고 면책이 아니어야 한다. 아니면 `판단 어려움` + 고정 안내문.
- 금액은 AI가 쓴 글을 쓰지 않는다: 유효 근거와 겹치는 보장표 항목의 `name`과 `amount`로 만든다(`"골절진단비 200,000원"`, 여러 개면 `, `로 잇기, 금액 없으면 null). AI가 낸 금액과 다르면 caveat `'AI가 말한 금액이 보장표와 달라 보장표 금액으로 안내합니다.'`.
- 시험: 보통약관 일반 조항만 근거 → 판단 어려움 / 보장표 항목 근거 → 유지 / 금액은 보장표 값 / 금액 불일치 caveat.

## Task 3: 저장과 기록 (PostgreSQL)

- `deploy/compose.dev.yaml`: `pgvector/pgvector:pg17`, 포트 55432, 개발 전용 계정. `npm run db:up`/`db:down`.
- `db/schema.sql` (시험 시작 때 적용):
  - `users(id uuid pk, created_at)`
  - `policies(id, user_id, product_name, certificate_enc bytea, created_at)` — 증권 내용(Certificate JSON)은 암호화해 저장
  - `coverage_tables(id, policy_id, user_id, version int, body_enc bytea, created_at)` — 보장표는 버전마다 새 행, 고치지 않음
  - `records(id, user_id, policy_id, coverage_table_id, question_enc, verdict_enc, verdict_kind, created_at)` — 질문·판정 기록
  - `outcomes(id, record_id, user_id, status ('받음'|'못 받음'|'미청구'), amount int null, reason_enc, created_at)` — 결과 기록(여러 번 남길 수 있고 마지막 것이 현재)
  - `coverage_tables`, `records`, `outcomes`는 UPDATE를 막는 트리거. DELETE는 주인만.
  - 모든 표 RLS: `user_id = current_setting('app.user_id')::uuid`. 앱은 RLS를 우회하지 않는 역할로 접속.
- `src/server/crypto.ts`: `encrypt(plain: string, key: Buffer): Buffer`, `decrypt(buf: Buffer, key: Buffer): string` (AES-256-GCM, 무작위 IV).
- `src/server/store.ts`: `withUser(userId, fn)`(트랜잭션 + `set local app.user_id`), `savePolicy`, `saveCoverageTable`(다음 버전 번호), `saveRecord`, `addOutcome`, `listRecords(userId)`, `deleteAllMine(userId)`.
- 시험(`tests/db/*.db.test.ts`, `npm run test:db`): 남의 기록은 안 보임(RLS) / 기록 UPDATE는 오류 / 보장표 새 버전이 쌓이고 옛 버전은 그대로 / 저장된 바이트에 질문 글자가 평문으로 없음 / 내 데이터 전부 지우기.

## Task 4: 의미 검색

- `src/server/embed.ts`: 무료 다국어 문장 임베딩 모델을 이 컴퓨터에서 돌린다(`@huggingface/transformers` + `Xenova/multilingual-e5-small`, 처음 한 번 내려받기). `embed(texts: string[]): Promise<number[][]>`.
- `findRelevant`에 선택 인자 `semantic?: Map<clauseId, number>`(질문과 조항의 유사도 0~1)를 받아 점수에 더한다(낱말 점수와 함께). 의미 점수 계산은 호출하는 쪽에서.
- 조항 임베딩은 pgvector 표 `clause_embeddings(policy_key, clause_id, embedding vector(384))`에 저장해 재사용.
- 시험: 가짜 임베딩으로 의미 점수가 순위를 바꾸는지 / 실제 약관 점검 대본에서 "남의 차를 긁었어요" 상위에 배상책임 지급사유.

## 마지막

- 전체 검토 1회(가장 성능 좋은 모델), 고칠 것 고치고 main에 합치기, HANDOFF 갱신.
