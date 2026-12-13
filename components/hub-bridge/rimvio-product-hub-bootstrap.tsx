"use client";

import { useEffect } from "react";
import {
  ensureDefaultProductHubConnected,
  shouldAutoConnectProductHub,
} from "@/lib/hub-bridge/product-hub";
import { syncProductHubPipeline } from "@/lib/hub-bridge/sync-product-pipeline";

/** Keeps Main Agent discovery in sync with hub.rimvio.com published releases. */
export function RimvioProductHubBootstrap() {
  useEffect(() => {
    if (!shouldAutoConnectProductHub()) return;
    ensureDefaultProductHubConnected();
    void syncProductHubPipeline().catch(() => undefined);
  }, []);
  return null;
}
