# Domain Work Package (Main Agent 관점)

Creator·Hub에서 사람이 가르친 도메인은 **하나의 실행 패키지**로 묶여 Main Agent가 읽는다.

**전체 스펙 (Creator · 8-unit · Publish 게이트):**  
Hub monorepo `rimvio-agent-and-hub/docs/RIMVIO_DOMAIN_WORK_PACKAGE.md`  
**코드 SSOT:** `rimvio-agent-and-hub/shared/domain-work-package.ts`  
**Consumer 미러 타입:** `lib/hub-bridge/domain-work-package.ts`

## 한 줄

```text
사람: 가르치기 → 확정(confirmed) → Test Lab → Publish
AI:   ReleasePackage / DomainAgentReadModel 만 입력 — selector·가격 발명 금지
```

## Main Agent가 쓰는 ingress

| 입력 | 동작 |
|------|------|
| `releasePackageId` | Hub `POST /api/agent/run` (브리지: `/api/hub-bridge/agent/run`) |
| Capability Index sync | 게시된 capability + `releasePackageId` 태그 |
| `utterance` | 사용자 말 — 패키지 안 Instruction·semantic과 매칭 |

배포 연결: [`DEPLOY_PRODUCT_UNITY.md`](./DEPLOY_PRODUCT_UNITY.md)

## 사람에게 필요한 최소 산출물

1. **teachingGoal** — 한 줄
2. **confirmed Element** — semantic preset (`domain-semantics`)
3. **Test Lab passed** — `sourceTestExecutionId`
4. **Publish** — certified release

이 네 가지 없으면 Main Agent는 “준비만” 모드(prepare)로 남고 certified Run은 하지 않는다.
