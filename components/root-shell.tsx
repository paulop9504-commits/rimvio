"use client";

import type { ReactNode } from "react";
import { Suspense } from "react";
import { AgentCoordinationAttentionMount } from "@/components/market/agent-coordination-attention-mount";
import { RimvioProductHubBootstrap } from "@/components/hub-bridge/rimvio-product-hub-bootstrap";
import { CoordinationMountErrorBoundary } from "@/components/market/coordination-mount-error-boundary";
import { AuthGate } from "@/components/auth-gate";
import { Providers } from "@/components/providers";
import type { AppLocale } from "@/lib/i18n/types";

type RootShellProps = {
  children: ReactNode;
  initialLocale: AppLocale;
};

/** Root layout shell: locale/providers → AuthGate → app pages. */
export function RootShell({ children, initialLocale }: RootShellProps) {
  return (
    <Providers initialLocale={initialLocale}>
      <CoordinationMountErrorBoundary>
        <AgentCoordinationAttentionMount />
        <RimvioProductHubBootstrap />
      </CoordinationMountErrorBoundary>
      <Suspense fallback={null}>
        <AuthGate>{children}</AuthGate>
      </Suspense>
    </Providers>
  );
}
