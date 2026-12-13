# Main Agent ↔ Hub — 배포·릴리즈 파이프라인 연결

한 제품, 두 표면:

| 표면 | Vercel 프로젝트 | 공개 URL |
|------|-----------------|----------|
| **rimvio.com** | `rimvio` | **`/`** 에이전트 · **`/hub/*`** 제작·자산 (같은 도메인) |
| **Hub Runtime (certified)** | `rimvio-blank` | **`https://hub.rimvio.com`** — Test Lab · Publish API (브리지) |

SSOT: `lib/product/public-surfaces.ts`

## 릴리즈 파이프라인 (Adobe-style)

```text
Creator 학습 → Test Lab (sourceTestExecutionId, verdict=pass)
  → POST /api/release-packages (Hub)
  → Main GET /api/hub-bridge/release-packages (프록시)
  → Capability Index 동기화
  → Main Agent Run → POST /api/hub-bridge/agent/run → Hub /api/agent/run
```

## 환경 변수

### Consumer (`d:\rimvio` — Main Agent)

| 변수 | 용도 |
|------|------|
| `NEXT_PUBLIC_RIMVIO_HUB_URL` | 공개 Hub URL (기본 `https://hub.rimvio.com`) |
| `RIMVIO_HUB_URL` | 서버 프록시용 (Preview에서 production Hub를 볼 때) |
| `RIMVIO_HUB_API_TOKEN` | (선택) 향후 S2S 인증 |
| `NEXT_PUBLIC_RIMVIO_HUB_AUTO_CONNECT` | `0`이면 앱 로드 시 자동 sync 끔 |

### Hub (`rimvio-agent-and-hub/frontend`)

| 변수 | 용도 |
|------|------|
| `BROWSER_RUNTIME_URL` + `RUNTIME_API_TOKEN` | certified Agent Run (Live Browser) |
| `MVP_STUB` | 로컬 스텁 (프로덕션에서는 끄기) |

## Vercel env 스크립트

| Repo | 스크립트 |
|------|-----------|
| Consumer | `pwsh scripts/product-unity-vercel-env.ps1` · `-Push` · `-PushHub` |
| Hub | `pwsh scripts/product-unity-vercel-env.ps1` (monorepo 루트) · `-Push` |

Hub 파이프라인 헬스: `GET /api/pipeline/health` (데이터 디렉터리 · 게시 건수 · Browser Runtime).

## 검증

Consumer 로컬:

```bash
curl http://localhost:3000/api/hub-bridge/health
curl http://localhost:3000/api/hub-bridge/release-packages
```

Hub 프로덕션:

```bash
curl https://hub.rimvio.com/api/release-packages
```

## Git 정책

- Hub 파이프라인 변경은 `rimvio-agent-and-hub`에 커밋·푸시 후 `vercel deploy --prod`
- Consumer 브리지는 `d:\rimvio`에 커밋
- **둘 다 배포**해야 프로덕션에서 끊기지 않음 (`CLI만 배포` 금지)

## 코드 SSOT

- Hub 릴리즈 타입: `rimvio-agent-and-hub/shared/release-package.ts`
- Consumer 미러: `lib/hub-bridge/contracts/release-package.ts` (필드 동기화 유지)

도메인 가르치기·AI 실행 패키징: [`RIMVIO_DOMAIN_WORK_PACKAGE.md`](./RIMVIO_DOMAIN_WORK_PACKAGE.md) · Hub `shared/domain-work-package.ts`
- 브리지: `lib/hub-bridge/`, `app/api/hub-bridge/`
