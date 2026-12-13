import {
  resolveHubServerOrigin,
  listHubReleasePackagesServer,
  filterPublishedCertifiedReleases,
} from "@/lib/hub-bridge";

async function main() {
  const origin = resolveHubServerOrigin();
  const packages = await listHubReleasePackagesServer();
  const certified = filterPublishedCertifiedReleases(packages);
  console.log("test-hub-bridge-pipeline:", {
    hubOrigin: origin,
    packageCount: packages.length,
    certifiedCount: certified.length,
    sampleIds: certified.slice(0, 3).map((p) => p.id),
  });
  if (packages.length === 0) {
    console.warn("Hub returned 0 packages — check RIMVIO_HUB_URL / network");
  }
}

void main();
