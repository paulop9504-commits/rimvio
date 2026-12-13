import { ensureDefaultProductHubConnected, RIMVIO_PRODUCT_HUB_ID } from "@/lib/hub-bridge/product-hub";
import { listHubReleasePackagesClient } from "@/lib/hub-bridge/release-packages";
import { mergeReleasePackagesIntoCapabilityIndex } from "@/lib/hub-bridge/merge-release-index";
import { readConnectedHub } from "@/lib/hub/federation/hub-connection-registry";
import { scanRemoteHub } from "@/lib/hub/federation/discovery/remote-hub-scan";

export type ProductPipelineSyncResult = {
  readonly hubConnected: boolean;
  readonly index: ReturnType<typeof mergeReleasePackagesIntoCapabilityIndex>;
  readonly scanCapabilityCount: number;
};

/** Client — pull rimvio.com releases into Main Agent discovery + federation scan. */
export async function syncProductHubPipeline(): Promise<ProductPipelineSyncResult> {
  ensureDefaultProductHubConnected();
  const packages = await listHubReleasePackagesClient();
  const index = mergeReleasePackagesIntoCapabilityIndex(packages);

  const hub = readConnectedHub(RIMVIO_PRODUCT_HUB_ID);
  let scanCapabilityCount = 0;
  if (hub) {
    const scan = await scanRemoteHub(hub);
    scanCapabilityCount = scan.capabilities.length;
  }

  return {
    hubConnected: Boolean(hub),
    index,
    scanCapabilityCount,
  };
}
