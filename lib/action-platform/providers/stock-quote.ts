/**
 * Runtime-only stock quote providers.
 * Agent Core must not import this for execution — Runtime dispatches here.
 */

export type QuoteTimeliness = "delayed" | "realtime";

export type StockQuoteRow = {
  query: string;
  companyName: string;
  symbol: string;
  market: string;
  price: number | null;
  currency: string | null;
  asOf: string | null;
  sourceUrl: string | null;
  status: "ok" | "unresolved" | "provider_error" | "missing_key";
  timeliness: QuoteTimeliness | null;
  error: string | null;
};

export type StockQuoteProviderId = "yahoo" | "alphavantage" | "mock";

export type StockQuoteProvider = {
  id: StockQuoteProviderId;
  /** mock is never live success. */
  kind: "live" | "mock";
  fetchQuotes(queries: string[], market: string): Promise<StockQuoteRow[]>;
};

const NAME_ALIASES: Record<string, { symbol: string; name: string; market: string }> = {
  삼성전자: { symbol: "005930.KS", name: "삼성전자", market: "KRX" },
  삼성: { symbol: "005930.KS", name: "삼성전자", market: "KRX" },
  "005930": { symbol: "005930.KS", name: "삼성전자", market: "KRX" },
  "005930.ks": { symbol: "005930.KS", name: "삼성전자", market: "KRX" },
  sk하이닉스: { symbol: "000660.KS", name: "SK하이닉스", market: "KRX" },
  하이닉스: { symbol: "000660.KS", name: "SK하이닉스", market: "KRX" },
  "000660": { symbol: "000660.KS", name: "SK하이닉스", market: "KRX" },
  "000660.ks": { symbol: "000660.KS", name: "SK하이닉스", market: "KRX" },
};

export function parseCompanyNames(utterance: string): string[] {
  const found: string[] = [];
  const lower = utterance.toLowerCase();
  for (const key of Object.keys(NAME_ALIASES)) {
    if (utterance.includes(key) || lower.includes(key.toLowerCase())) {
      const name = NAME_ALIASES[key]!.name;
      if (!found.includes(name)) found.push(name);
    }
  }
  return found;
}

export function resolveListedCompany(query: string): { symbol: string; name: string; market: string } | null {
  const key = query.trim().toLowerCase().replaceAll(" ", "");
  return NAME_ALIASES[key] ?? NAME_ALIASES[query.trim()] ?? null;
}

function unresolved(query: string, error: string, status: StockQuoteRow["status"] = "unresolved"): StockQuoteRow {
  return {
    query,
    companyName: query,
    symbol: "",
    market: "",
    price: null,
    currency: null,
    asOf: null,
    sourceUrl: null,
    status,
    timeliness: null,
    error,
  };
}

export function createMockStockQuoteProvider(rows: StockQuoteRow[]): StockQuoteProvider {
  return {
    id: "mock",
    kind: "mock",
    async fetchQuotes(queries) {
      return queries.map((query) => {
        const hit = rows.find((row) => row.query === query || row.companyName === query);
        return hit ?? unresolved(query, "mock catalog miss", "provider_error");
      });
    },
  };
}

async function yahooQuote(symbol: string, name: string, market: string, query: string): Promise<StockQuoteRow> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=1d`;
  const response = await fetch(url, {
    headers: { "User-Agent": "RimvioActionRuntime/1.0" },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    return unresolved(query, `yahoo HTTP ${response.status}`, "provider_error");
  }
  const body = (await response.json()) as {
    chart?: {
      result?: Array<{
        meta?: {
          regularMarketPrice?: number;
          currency?: string;
          exchangeName?: string;
          symbol?: string;
          regularMarketTime?: number;
        };
      }>;
      error?: { description?: string };
    };
  };
  const meta = body.chart?.result?.[0]?.meta;
  const price = meta?.regularMarketPrice;
  if (typeof price !== "number") {
    return unresolved(query, body.chart?.error?.description ?? "yahoo quote missing", "provider_error");
  }
  const asOf = meta.regularMarketTime
    ? new Date(meta.regularMarketTime * 1000).toISOString()
    : new Date().toISOString();
  return {
    query,
    companyName: name,
    symbol: meta.symbol ?? symbol,
    market: meta.exchangeName ?? market,
    price,
    currency: meta.currency ?? "KRW",
    asOf,
    sourceUrl: `https://finance.yahoo.com/quote/${encodeURIComponent(symbol)}`,
    status: "ok",
    timeliness: "delayed",
    error: null,
  };
}

export function createYahooStockQuoteProvider(): StockQuoteProvider {
  return {
    id: "yahoo",
    kind: "live",
    async fetchQuotes(queries, market) {
      const rows: StockQuoteRow[] = [];
      for (const query of queries) {
        const listed = resolveListedCompany(query);
        if (!listed) {
          rows.push(unresolved(query, "종목 식별 실패 — Runtime alias에 없는 기업"));
          continue;
        }
        try {
          rows.push(await yahooQuote(listed.symbol, listed.name, listed.market || market, query));
        } catch (error) {
          rows.push(
            unresolved(query, error instanceof Error ? error.message : "yahoo network error", "provider_error"),
          );
        }
      }
      return rows;
    },
  };
}

export function createAlphaVantageStockQuoteProvider(apiKey: string | undefined): StockQuoteProvider {
  return {
    id: "alphavantage",
    kind: "live",
    async fetchQuotes(queries) {
      if (!apiKey) {
        return queries.map((query) =>
          unresolved(query, "ALPHA_VANTAGE_API_KEY 가 없습니다.", "missing_key"),
        );
      }
      return queries.map((query) => unresolved(query, "Alpha Vantage adapter는 이 MVP에서 Yahoo로 대체합니다.", "provider_error"));
    },
  };
}

export function resolveStockQuoteProvider(override?: StockQuoteProvider): StockQuoteProvider {
  if (override) return override;
  const named = process.env.RIMVIO_STOCK_PROVIDER?.trim().toLowerCase();
  if (named === "mock") {
    throw new Error("RIMVIO_STOCK_PROVIDER=mock 은 테스트 전용입니다. live 성공으로 쓰지 마세요.");
  }
  if (named === "alphavantage") {
    return createAlphaVantageStockQuoteProvider(process.env.ALPHA_VANTAGE_API_KEY);
  }
  return createYahooStockQuoteProvider();
}

export function quotesToTable(rows: StockQuoteRow[], collectedAt: string): {
  title: string;
  columns: string[];
  rows: Array<Array<string | number>>;
} {
  return {
    title: `주식 브리프 ${collectedAt}`,
    columns: ["기업명", "종목 코드", "시장", "주가", "통화", "기준 날짜 및 시각", "출처", "데이터 상태", "시세구분"],
    rows: rows.map((row) => [
      row.companyName,
      row.symbol || "—",
      row.market || "—",
      row.price ?? "—",
      row.currency ?? "—",
      row.asOf ?? "—",
      row.sourceUrl ?? "—",
      row.status,
      row.timeliness ?? "unknown",
    ]),
  };
}
