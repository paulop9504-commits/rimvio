/**
 * Phase 14 table spec. One declaration drives:
 *  - row validation for the file store (offline SSOT),
 *  - SQL generation for the Postgres store,
 *  - a test that the 086 migration really has every column declared here.
 * Column names are camelCase here and snake_case in Postgres.
 */

export type ColType = "text" | "int" | "bool" | "json" | "ts";
export type ColSpec = ColType | `${ColType}?`;

export type TableSpec = {
  name: string;
  cols: Record<string, ColSpec>;
  /** Extra unique groups (the primary key `id` is always unique). */
  unique: string[][];
  /** Append-only: update/delete are impossible (file store throws, SQL trigger raises). */
  appendOnly: boolean;
};

function table(name: string, cols: Record<string, ColSpec>, unique: string[][] = [], appendOnly = false): TableSpec {
  return { name, cols: { id: "text", ...cols }, unique, appendOnly };
}

export const NETWORK_TABLES = {
  creators: table(
    "network_creators",
    {
      userId: "text",
      kind: "text",
      displayName: "text",
      bio: "text",
      links: "json",
      status: "text",
      tosVersion: "text",
      tosAcceptedAt: "ts",
      tosHash: "text",
      taxCountry: "text?",
      taxStatus: "text",
      createdAt: "ts",
      updatedAt: "ts",
    },
    [["userId"]],
  ),
  publications: table(
    "network_publications",
    {
      actionId: "text",
      version: "text",
      creatorId: "text",
      state: "text",
      manifestHash: "text",
      manifest: "json",
      checklist: "json",
      verification: "json?",
      review: "json?",
      governanceState: "text?",
      securityVerdict: "text?",
      createdAt: "ts",
      updatedAt: "ts",
      publishedAt: "ts?",
    },
    [["actionId", "version"]],
  ),
  licenses: table(
    "network_licenses",
    {
      actionId: "text",
      version: "text",
      creatorId: "text",
      kind: "text",
      commercialUse: "bool",
      redistribution: "bool",
      modification: "bool",
      scope: "text",
      termDays: "int?",
      validFrom: "ts",
      validUntil: "ts?",
      termsText: "text",
      termsHash: "text",
      allowedUserIds: "json",
      createdAt: "ts",
    },
    [["actionId", "version"]],
    true,
  ),
  licenseConsents: table(
    "network_license_consents",
    { licenseId: "text", userId: "text", termsHash: "text", acceptedAt: "ts" },
    [["licenseId", "userId"]],
    true,
  ),
  pricePlans: table(
    "network_price_plans",
    {
      actionId: "text",
      creatorId: "text",
      priceVersion: "int",
      currency: "text",
      unit: "text",
      amountMinor: "int",
      minMinor: "int",
      maxMinor: "int",
      effectiveFrom: "ts",
      supersedesId: "text?",
      createdAt: "ts",
    },
    [["actionId", "priceVersion"]],
    true,
  ),
  runApprovals: table(
    "network_run_approvals",
    {
      userId: "text",
      actionId: "text",
      actionVersion: "text",
      pricePlanId: "text",
      currency: "text",
      maxMinor: "int",
      quantity: "int",
      planId: "text?",
      nodeId: "text?",
      approvedAt: "ts",
      expiresAt: "ts",
    },
    [],
    true,
  ),
  usageEvents: table(
    "network_usage_events",
    {
      idempotencyKey: "text",
      userId: "text",
      executionId: "text?",
      planId: "text?",
      nodeId: "text?",
      actionId: "text",
      actionVersion: "text",
      creatorId: "text",
      licenseId: "text?",
      pricePlanId: "text?",
      execStatus: "text",
      verifyStatus: "text",
      quantity: "int",
      billable: "bool",
      billableReason: "text",
      amountMinor: "int",
      currency: "text",
      chargeId: "text?",
      createdAt: "ts",
    },
    [["idempotencyKey"]],
    true,
  ),
  charges: table(
    "network_charges",
    {
      usageId: "text",
      userId: "text",
      creatorId: "text",
      actionId: "text",
      status: "text",
      amountMinor: "int",
      capturedMinor: "int",
      refundedMinor: "int",
      currency: "text",
      provider: "text",
      providerMode: "text",
      providerRef: "text?",
      approvalId: "text?",
      idempotencyKey: "text",
      createdAt: "ts",
      updatedAt: "ts",
    },
    [["usageId"], ["idempotencyKey"]],
  ),
  ledger: table(
    "network_ledger",
    {
      journalId: "text",
      seq: "int",
      account: "text",
      amountMinor: "int",
      currency: "text",
      kind: "text",
      mode: "text",
      chargeId: "text?",
      usageId: "text?",
      creatorId: "text?",
      actionId: "text?",
      refEntryId: "text?",
      period: "text",
      idempotencyKey: "text",
      meta: "json",
      createdAt: "ts",
    },
    [["idempotencyKey"], ["journalId", "seq"]],
    true,
  ),
  splitPolicies: table(
    "network_split_policies",
    {
      scope: "text",
      scopeId: "text",
      version: "int",
      creatorBps: "int",
      platformBps: "int",
      effectiveFrom: "ts",
      createdBy: "text",
      createdAt: "ts",
    },
    [["scope", "scopeId", "version"]],
    true,
  ),
  settlements: table(
    "network_settlements",
    {
      creatorId: "text",
      actionId: "text",
      period: "text",
      currency: "text",
      mode: "text",
      grossMinor: "int",
      refundsMinor: "int",
      feesMinor: "int",
      deductionsMinor: "int",
      netMinor: "int",
      creatorMinor: "int",
      platformMinor: "int",
      policyId: "text",
      state: "text",
      holdReason: "text?",
      journalId: "text?",
      createdAt: "ts",
    },
    [["creatorId", "actionId", "period", "currency", "mode"]],
    true,
  ),
  disputes: table("network_disputes", {
    type: "text",
    status: "text",
    filedBy: "text",
    usageId: "text?",
    chargeId: "text?",
    executionId: "text?",
    creatorId: "text?",
    actionId: "text?",
    evidenceRefs: "json",
    description: "text",
    resolution: "json?",
    createdAt: "ts",
    updatedAt: "ts",
  }),
  payouts: table(
    "network_payouts",
    {
      creatorId: "text",
      currency: "text",
      mode: "text",
      status: "text",
      amountMinor: "int",
      thresholdMinor: "int",
      requestedBy: "text",
      approvedBy: "text?",
      providerRef: "text?",
      failureReason: "text?",
      holdReason: "text?",
      statement: "json",
      idempotencyKey: "text",
      createdAt: "ts",
      updatedAt: "ts",
    },
    [["idempotencyKey"]],
  ),
  auditLog: table(
    "network_audit_log",
    {
      at: "ts",
      actorId: "text",
      actorRole: "text",
      event: "text",
      entityType: "text",
      entityId: "text",
      detail: "json",
    },
    [],
    true,
  ),
  webhookEvents: table(
    "network_webhook_events",
    {
      provider: "text",
      providerEventId: "text",
      signatureOk: "bool",
      payloadHash: "text",
      processed: "bool",
      outcome: "text",
      at: "ts",
    },
    [["provider", "providerEventId"]],
    true,
  ),
} as const satisfies Record<string, TableSpec>;

export type TableName = keyof typeof NETWORK_TABLES;
export type Row = Record<string, unknown>;

export function snake(name: string): string {
  return name.replace(/[A-Z]/g, (ch) => `_${ch.toLowerCase()}`);
}

export function camel(name: string): string {
  return name.replace(/_([a-z])/g, (_, ch: string) => ch.toUpperCase());
}

export function colInfo(spec: ColSpec): { type: ColType; nullable: boolean } {
  return spec.endsWith("?")
    ? { type: spec.slice(0, -1) as ColType, nullable: true }
    : { type: spec as ColType, nullable: false };
}

export function validateRow(spec: TableSpec, row: Row): void {
  for (const key of Object.keys(row)) {
    if (!(key in spec.cols)) throw new Error(`${spec.name}: unknown column ${key}`);
  }
  for (const [key, colSpec] of Object.entries(spec.cols)) {
    const { type, nullable } = colInfo(colSpec);
    const value = row[key];
    if (value === undefined || value === null) {
      if (!nullable) throw new Error(`${spec.name}.${key} is required`);
      continue;
    }
    const ok =
      type === "text"
        ? typeof value === "string"
        : type === "ts"
          ? typeof value === "string" && !Number.isNaN(Date.parse(value))
          : type === "int"
            ? typeof value === "number" && Number.isSafeInteger(value)
            : type === "bool"
              ? typeof value === "boolean"
              : typeof value === "object";
    if (!ok) throw new Error(`${spec.name}.${key} must be ${type}`);
  }
}
