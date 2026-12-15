/**
 * Official-source checks for a Software manifest.
 * Catalog identity is not Authenticode, and a hash is not publisher trust.
 */
import type { SoftwareManifest, SoftwareVerificationFacts } from "@/lib/action-platform/software/types";

const WINGET_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{1,120}$/;

function hostAllowed(website: string, allowedHosts: string[]): boolean {
  try {
    const url = new URL(website);
    if (url.protocol !== "https:") return false;
    const host = url.hostname.toLowerCase();
    return allowedHosts.some((h) => {
      const allowed = h.toLowerCase();
      return host === allowed || host.endsWith(`.${allowed}`);
    });
  } catch {
    return false;
  }
}

export function architectureCompatible(sw: SoftwareManifest, hostArch = process.arch): boolean {
  if (sw.architecture.includes("any")) return true;
  if (sw.architecture.includes(hostArch as SoftwareManifest["architecture"][number])) return true;
  // Windows x64 packages run on arm64 via emulation; still not a signature claim.
  if (hostArch === "arm64" && sw.architecture.includes("x64")) return true;
  return false;
}

export function verifySoftwareCandidate(
  sw: SoftwareManifest,
  hostArch = process.arch,
): SoftwareVerificationFacts {
  const reasons: string[] = [];
  const publisherNamed = sw.publisher.trim().length > 1;
  const officialWebsiteHttps = sw.officialWebsite.startsWith("https://");
  const hostAllowlisted = hostAllowed(sw.officialWebsite, sw.allowedDownloadHosts);
  const windowsCompatible = sw.platform.includes("windows");
  const archOk = architectureCompatible(sw, hostArch);
  const licenseKnown = sw.license.trim().length > 1 && sw.license.trim().toLowerCase() !== "unknown";
  const hashKnown = Boolean(sw.sha256 && /^[a-f0-9]{64}$/i.test(sw.sha256));
  const wingetIdWellFormed =
    sw.installationMethod !== "winget" ? true : Boolean(sw.wingetId && WINGET_ID.test(sw.wingetId));
  const publisherIdentityInCatalog =
    (sw.trustLevel === "curated_high" || sw.trustLevel === "winget_source" || sw.trustLevel === "official_url") &&
    publisherNamed &&
    officialWebsiteHttps &&
    hostAllowlisted;

  if (!publisherNamed) reasons.push("publisher_missing");
  if (!officialWebsiteHttps) reasons.push("official_website_not_https");
  if (!hostAllowlisted) reasons.push("official_website_host_not_allowlisted");
  if (!windowsCompatible) reasons.push("windows_incompatible");
  if (!archOk) reasons.push("architecture_incompatible");
  if (!licenseKnown) reasons.push("license_unknown");
  if (!hashKnown) reasons.push("hash_unknown_publisher_trust_not_from_hash");
  if (!wingetIdWellFormed) reasons.push("winget_id_invalid");
  if (sw.trustLevel === "unverified" || sw.trustLevel === "blocked") reasons.push(`trust:${sw.trustLevel}`);
  if (!publisherIdentityInCatalog) reasons.push("publisher_not_in_catalog");
  reasons.push("signature_not_checked");

  const eligible =
    publisherNamed &&
    officialWebsiteHttps &&
    hostAllowlisted &&
    windowsCompatible &&
    archOk &&
    licenseKnown &&
    wingetIdWellFormed &&
    sw.trustLevel !== "unverified" &&
    sw.trustLevel !== "blocked" &&
    publisherIdentityInCatalog;

  return {
    publisherNamed,
    officialWebsiteHttps,
    hostAllowlisted,
    windowsCompatible,
    architectureCompatible: archOk,
    licenseKnown,
    free: sw.free,
    hashKnown,
    publisherIdentityInCatalog,
    signatureVerified: false,
    wingetIdWellFormed,
    eligible,
    reasons,
  };
}
