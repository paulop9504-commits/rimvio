# First Real-World Action — `research.stock-brief`

**Law:** Hub-only Agent. Quotes are collected **only** in Runtime via a swappable Data Provider. Mock results are never `dataMode: live`.

## Action

| Field | Value |
|---|---|
| id | `research.stock-brief` |
| version | `1.0.0` |
| adapter | `api` (`network: true`) |
| dataMode (declared) | `live` |
| default Provider | Yahoo Finance chart API (**delayed** quotes, no API key) |
| optional | `RIMVIO_STOCK_PROVIDER=alphavantage` requires `ALPHA_VANTAGE_API_KEY` |

## Flow

```text
NL → Discovery → Compose → Input (companies[]) → Permission (outbound quote)
  → Runtime stock_brief → Provider → normalize → verify → xlsx → Evidence
```

## How to run

```bash
npm run test:action-platform
# UI / API
# "삼성전자와 SK하이닉스의 최신 주가 및 주요 정보를 조사해서 Excel로 정리해줘."
```

Yahoo can fail (network, rate limit). Failure is `failed` / `partial`, never fixture prices labeled live.

## Mock vs live

| Provider `kind` | `dataMode` | `verified` live success |
|---|---|---|
| `mock` | `fixture` | never |
| `yahoo` with real quotes | `live` | only if verification rules pass |
| missing Alpha Vantage key | `fixture` + `missing_key` | never |

## Hub control

Same as shutdown: `setActionDeployment("research.stock-brief", "published" \| "disabled" \| "deleted")`.
