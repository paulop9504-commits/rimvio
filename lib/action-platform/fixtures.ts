import { readFileSync } from "node:fs";
import path from "node:path";
import { platformRoot, safeSegment } from "@/lib/action-platform/store";
import type { TableData } from "@/lib/action-platform/types";

const SEMICONDUCTOR: TableData = {
  title: "반도체 주간 브리프",
  columns: ["기업", "헤드라인", "등락", "메모", "데이터출처"],
  rows: [
    ["삼성전자", "샘플: HBM 출하 일정 언급", "+1.4%", "실시간 시세 아님", "fixture:semiconductor-week"],
    ["SK하이닉스", "샘플: 공급 계약 보도 요약", "+2.1%", "실시간 시세 아님", "fixture:semiconductor-week"],
    ["TSMC", "샘플: 선단 공정 가동률 코멘트", "-0.4%", "실시간 시세 아님", "fixture:semiconductor-week"],
    ["엔비디아", "샘플: 데이터센터 수요 코멘트", "+0.8%", "실시간 시세 아님", "fixture:semiconductor-week"],
    ["ASML", "샘플: 장비 수주 잔고 언급", "+0.3%", "실시간 시세 아님", "fixture:semiconductor-week"],
  ],
};

const COMMERCE: TableData = {
  title: "판매처 가격 비교",
  columns: ["판매처", "상품", "가격", "통화", "데이터출처"],
  rows: [
    ["샘플마트", "무선이어폰", 89000, "KRW", "fixture:commerce-prices"],
    ["샘플샵", "무선이어폰", 76000, "KRW", "fixture:commerce-prices"],
    ["샘플딜", "무선이어폰", 82000, "KRW", "fixture:commerce-prices"],
    ["샘플마트", "기계식키보드", 129000, "KRW", "fixture:commerce-prices"],
    ["샘플샵", "기계식키보드", 119000, "KRW", "fixture:commerce-prices"],
  ],
};

function queryOf(input: Record<string, unknown>): string {
  const raw = input.query ?? input.sector ?? input.product ?? "";
  return String(raw).trim().toLowerCase();
}

export function loadFixture(fixtureId: string, input: Record<string, unknown>): TableData | null {
  if (fixtureId === "semiconductor-week") {
    const query = queryOf(input);
    const rows = query
      ? SEMICONDUCTOR.rows.filter((row) => row.join(" ").toLowerCase().includes(query) || query.includes("반도체"))
      : SEMICONDUCTOR.rows;
    return { ...SEMICONDUCTOR, rows: rows.length > 0 ? rows : SEMICONDUCTOR.rows };
  }
  if (fixtureId.startsWith("studio-result-")) {
    try {
      const file = path.join(platformRoot(), "fixtures", `${safeSegment(fixtureId)}.json`);
      const parsed = JSON.parse(readFileSync(file, "utf8")) as TableData;
      if (!Array.isArray(parsed.columns) || !Array.isArray(parsed.rows)) return null;
      return parsed;
    } catch {
      return null;
    }
  }
  if (fixtureId === "commerce-prices") {
    const query = queryOf(input);
    const rows = query
      ? COMMERCE.rows.filter((row) => String(row[1]).toLowerCase().includes(query))
      : COMMERCE.rows;
    return { ...COMMERCE, rows };
  }
  return null;
}

export function lowestPrice(table: TableData): { price: number; seller: string } | null {
  const index = table.columns.indexOf("가격");
  const sellerIndex = table.columns.indexOf("판매처");
  if (index < 0) return null;
  let best: { price: number; seller: string } | null = null;
  for (const row of table.rows) {
    const price = row[index];
    if (typeof price !== "number") continue;
    if (!best || price < best.price) {
      best = { price, seller: sellerIndex >= 0 ? String(row[sellerIndex]) : "" };
    }
  }
  return best;
}
