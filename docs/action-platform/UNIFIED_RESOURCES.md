# Unified Resource Creation & Management

**Status:** MVP (file-backed, same as Resource Pools / Data Pool workspace)  
**Wire:** `lib/unified-resource/` · Hub `/hub/resources` · `POST /api/platform/unified-resources`

Studio와 Hub를 재작성하지 않는다. Create Resource가 **유형별 작업장**으로 보낸다.

```text
Create Resource
  → Action/Tool/Data  → 기존 Studio
  → Product/Service/Knowledge → Hub 전용 폼
  → Agent/Application → Draft only (runtime not shipped)
  → Validate → Preview → Publish → ResourcePassport catalog
  → Agent consume by type (invoke / query / reference / recommend / inquire / delegate)
```

**Not Postgres.** Runtime SSOT = `ACTION_PLATFORM_ROOT/unified-resources/*.json` + Hub catalog JSON. 주문·결제는 이 테이블에 넣지 않음.

## Agent

Product/Service 게시는 **실행하지 않는다**. `중고 에어팟` 질의 → `unifiedDiscover` hits + consumeMode `recommend`.

| 기능 | 상태 |
|------|------|
| Create Resource 유형 선택 | Implemented |
| My Resources 필터 | Implemented |
| Product/Service/Knowledge CRUD + validate + publish | Implemented |
| Action/Data → Studio | Implemented (링크) |
| Agent/Application publish | Blocked (runtime 없음) |
| 공통 생명주기 | Implemented |
| Postgres | Not Implemented (file store) |
| 주문/결제 | Not Implemented |
| 모바일 상품 전용 앱 | Not Implemented |
