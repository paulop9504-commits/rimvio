# Schema Mapper — implementation status

| 기능 | 상태 | 비고 |
|---|---|---|
| 상단 Navigation (Data/Schema/…) | **Partially Implemented** | Studio workspace tabs; Search/Notifications/Profile not shipped |
| Project Explorer | **Partially Implemented** | 기존 FileExplorer; +New/Validation Center/Share **Not Implemented** |
| XLSX Upload | **Partially Implemented** | Zip/XML parser · 복잡 시트/수식 미지원 |
| CSV Upload | **Implemented** | Data Workspace 재사용 |
| Sheet Selector | **Partially Implemented** | XLSX multi-sheet when parse succeeds |
| Schema Mapping UI | **Implemented** | `SchemaMapperWorkspace.tsx` |
| AI Mapping (heuristic) | **Implemented** | 실제 confidence 점수 · LLM 아님 |
| Manual Mapping | **Implemented** | Draft until Save/Approve |
| Save (draft) | **Implemented** | `PUT .../schema/draft` |
| Validation | **Implemented** | `POST .../schema/validate` · quality score |
| Approval | **Implemented** | 모달 · `POST .../schema/approve` |
| Canonical Registration | **Implemented** | Data Workspace Canonicalize (별도 승인) |
| Hub Publish | **Implemented** | 기존 publish API |
| Version History | **Partially Implemented** | mappingHistory on package only |
| AI Assistant (NL) | **Partially Implemented** | 규칙 기반 draft 제안 · full LLM **Not Implemented** |
| Validation Center / ACL | **Not Implemented** | |

**원칙:** AI 제안 ≠ 승인 ≠ Canonical ≠ Hub Publish — 단계 분리 유지.