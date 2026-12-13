import { ingestObservation } from "@/lib/data-pool/ingest";
import { listObservations, putEntity, putMetric, putSource } from "@/lib/data-pool/store";
import { verifyObservationCluster } from "@/lib/data-pool/verify";
import { deriveOperatingMargin } from "@/lib/data-pool/derive";

/** Deterministic demo universe for CI — fictional Q3 2026 figures. */
export async function seedSamsungElectronicsDemo(): Promise<{
  entityId: string;
  revenueFactId: string | null;
  validationStatus: string;
}> {
  const now = new Date().toISOString();
  const entityId = "KRX:005930";

  await putEntity({
    id: entityId,
    name: "Samsung Electronics",
    kind: "company",
    aliases: ["삼성전자", "005930"],
    identifiers: { krx: "005930", isin: "KR7005930003" },
    createdAt: now,
  });

  await putMetric({
    id: "revenue",
    name: "Revenue",
    description: "Period revenue",
    unit: "KRW",
    valueKind: "period_fixed",
    createdAt: now,
  });
  await putMetric({
    id: "operating_income",
    name: "Operating income",
    description: "Period operating income",
    unit: "KRW",
    valueKind: "period_fixed",
    createdAt: now,
  });
  await putMetric({
    id: "operating_margin",
    name: "Operating margin",
    description: "operating_income / revenue",
    unit: "ratio",
    valueKind: "period_fixed",
    createdAt: now,
  });

  await putSource({
    id: "src_dart_official",
    name: "Official Filing (demo)",
    kind: "official_filing",
    citesSourceId: null,
    trustTier: "primary",
    createdAt: now,
  });
  await putSource({
    id: "src_provider_a",
    name: "Market Data Provider A",
    kind: "market_data_provider",
    citesSourceId: "src_dart_official",
    trustTier: "secondary",
    createdAt: now,
  });
  await putSource({
    id: "src_creator_a",
    name: "Creator A",
    kind: "creator_upload",
    citesSourceId: "src_dart_official",
    trustTier: "tertiary",
    creatorId: "creator_a",
    createdAt: now,
  });
  await putSource({
    id: "src_creator_b",
    name: "Creator B",
    kind: "creator_upload",
    citesSourceId: null,
    trustTier: "tertiary",
    creatorId: "creator_b",
    createdAt: now,
  });

  const period = "2026-Q3";
  const publishedAt = "2026-10-10T00:00:00.000Z";
  const revenueOfficial = 100_000_000_000_000; // 100조 (demo)
  const revenueConflict = 98_000_000_000_000;
  const opIncome = 10_000_000_000_000;

  await ingestObservation({
    sourceId: "src_dart_official",
    entityId,
    metricId: "revenue",
    value: revenueOfficial,
    unit: "KRW",
    period,
    publishedAt,
    rawPayload: { filing: "demo-dart", revenue: revenueOfficial, period },
  });
  await ingestObservation({
    sourceId: "src_provider_a",
    entityId,
    metricId: "revenue",
    value: revenueOfficial,
    unit: "KRW",
    period,
    publishedAt,
    rawPayload: { provider: "A", cites: "official", revenue: revenueOfficial },
  });
  await ingestObservation({
    sourceId: "src_creator_a",
    entityId,
    metricId: "revenue",
    value: revenueOfficial,
    unit: "KRW",
    period,
    publishedAt,
    rawPayload: { creator: "A", revenue: revenueOfficial },
  });
  await ingestObservation({
    sourceId: "src_creator_b",
    entityId,
    metricId: "revenue",
    value: revenueConflict,
    unit: "KRW",
    period,
    publishedAt,
    rawPayload: { creator: "B", revenue: revenueConflict },
  });

  const revenueObs = await listObservations({ entityId, metricId: "revenue", period });
  const verified = await verifyObservationCluster(revenueObs);

  await ingestObservation({
    sourceId: "src_dart_official",
    entityId,
    metricId: "operating_income",
    value: opIncome,
    unit: "KRW",
    period,
    publishedAt,
    rawPayload: { filing: "demo-dart", operating_income: opIncome, period },
  });
  const opObs = await listObservations({ entityId, metricId: "operating_income", period });
  const opVerified = await verifyObservationCluster(opObs);

  if (verified.issued && opVerified.issued) {
    await deriveOperatingMargin({
      entityId,
      revenueFactId: verified.issued.id,
      operatingIncomeFactId: opVerified.issued.id,
      effectiveAt: publishedAt,
    });
  }

  return {
    entityId,
    revenueFactId: verified.issued?.id ?? null,
    validationStatus: verified.validation.status,
  };
}

async function ingestOfficialVerified(input: {
  entityId: string;
  metricId: string;
  value: number;
  unit: string;
  period?: string | null;
  publishedAt: string;
  effectiveAt?: string | null;
}): Promise<void> {
  await ingestObservation({
    sourceId: "src_dart_official",
    entityId: input.entityId,
    metricId: input.metricId,
    value: input.value,
    unit: input.unit,
    period: input.period ?? undefined,
    publishedAt: input.publishedAt,
    effectiveAt: input.effectiveAt ?? undefined,
    rawPayload: { filing: "demo-dart", metric: input.metricId, value: input.value, period: input.period },
  });
  const obs = await listObservations({
    entityId: input.entityId,
    metricId: input.metricId,
    period: input.period ?? undefined,
  });
  const verified = await verifyObservationCluster(obs);
  if (!verified.issued) {
    throw new Error(`failed to issue canonical fact ${input.entityId} ${input.metricId}`);
  }
}

async function ensureFinanceMetricIds(now: string): Promise<void> {
  const metrics = [
    { id: "net_income", name: "Net income", unit: "KRW", valueKind: "period_fixed" as const },
    { id: "equity", name: "Equity", unit: "KRW", valueKind: "period_fixed" as const },
    { id: "price", name: "Share price", unit: "KRW", valueKind: "point_in_time" as const },
    { id: "eps", name: "EPS", unit: "KRW", valueKind: "period_fixed" as const },
  ];
  for (const metric of metrics) {
    await putMetric({
      id: metric.id,
      name: metric.name,
      description: metric.name,
      unit: metric.unit,
      valueKind: metric.valueKind,
      createdAt: now,
    });
  }
}

async function seedSamsungValuationMetrics(period: string, publishedAt: string): Promise<void> {
  const entityId = "KRX:005930";
  await ingestOfficialVerified({
    entityId,
    metricId: "net_income",
    value: 8_000_000_000_000,
    unit: "KRW",
    period,
    publishedAt,
  });
  await ingestOfficialVerified({
    entityId,
    metricId: "equity",
    value: 200_000_000_000_000,
    unit: "KRW",
    period,
    publishedAt,
  });
  await ingestOfficialVerified({
    entityId,
    metricId: "eps",
    value: 5_000,
    unit: "KRW",
    period,
    publishedAt,
  });
  await ingestOfficialVerified({
    entityId,
    metricId: "price",
    value: 70_000,
    unit: "KRW",
    period: null,
    publishedAt,
    effectiveAt: "2026-10-11T00:00:00.000Z",
  });
}

/** Demo entity for multi-entity Formula Pool compare (fictional Q3 2026). */
export async function seedSkHynixDemo(): Promise<{ entityId: string }> {
  const now = new Date().toISOString();
  const entityId = "KRX:000660";
  const period = "2026-Q3";
  const publishedAt = "2026-10-10T00:00:00.000Z";

  await putEntity({
    id: entityId,
    name: "SK hynix",
    kind: "company",
    aliases: ["SK하이닉스", "하이닉스", "000660"],
    identifiers: { krx: "000660", isin: "KR7000660001" },
    createdAt: now,
  });

  await ensureFinanceMetricIds(now);

  await ingestOfficialVerified({
    entityId,
    metricId: "revenue",
    value: 50_000_000_000_000,
    unit: "KRW",
    period,
    publishedAt,
  });
  await ingestOfficialVerified({
    entityId,
    metricId: "operating_income",
    value: 8_000_000_000_000,
    unit: "KRW",
    period,
    publishedAt,
  });
  await ingestOfficialVerified({
    entityId,
    metricId: "net_income",
    value: 6_000_000_000_000,
    unit: "KRW",
    period,
    publishedAt,
  });
  await ingestOfficialVerified({
    entityId,
    metricId: "equity",
    value: 100_000_000_000_000,
    unit: "KRW",
    period,
    publishedAt,
  });
  await ingestOfficialVerified({
    entityId,
    metricId: "eps",
    value: 8_000,
    unit: "KRW",
    period,
    publishedAt,
  });
  await ingestOfficialVerified({
    entityId,
    metricId: "price",
    value: 200_000,
    unit: "KRW",
    period: null,
    publishedAt,
    effectiveAt: "2026-10-11T00:00:00.000Z",
  });

  return { entityId };
}

/** Seeds Samsung + SK hynix with ROE / PER / margin inputs for compare + Excel E2E. */
export async function seedFinancialCompareDemo(): Promise<{ entityIds: string[] }> {
  const period = "2026-Q3";
  const publishedAt = "2026-10-10T00:00:00.000Z";
  await seedSamsungElectronicsDemo();
  await ensureFinanceMetricIds(new Date().toISOString());
  await seedSamsungValuationMetrics(period, publishedAt);
  const sk = await seedSkHynixDemo();
  return { entityIds: ["KRX:005930", sk.entityId] };
}
