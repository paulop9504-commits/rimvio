/**
 * Phase 2.4 — Software resource (separate from Hub Action Manifest).
 * Software registered ≠ Agent can use every feature of that app.
 */

export type SoftwareTrustLevel =
  | "curated_high" // Rimvio catalog + known publisher
  | "winget_source" // winget package metadata
  | "official_url" // official HTTPS URL claimed
  | "unverified" // must not auto-install
  | "blocked";

export type SoftwareLifecycle =
  | "discovered"
  | "candidate"
  | "approved"
  | "downloading"
  | "downloaded"
  | "download_verified"
  | "verified"
  | "install_approved"
  | "installing"
  | "installed"
  | "launch_verified"
  | "failed"
  | "blocked"
  | "cancelled"
  | "verification_failed"
  | "publisher_unverified"
  | "permission_denied"
  | "install_timeout"
  | "launch_failed"
  | "already_installed"
  | "dry_run";

export type SoftwarePackageType = "winget" | "exe" | "msi" | "msix" | "unknown";

export type SoftwareManifest = {
  softwareId: string;
  name: string;
  publisher: string;
  version: string;
  description: string;
  platform: Array<"windows" | "macos" | "linux">;
  architecture: Array<"x64" | "arm64" | "x86" | "any">;
  license: string;
  free: boolean;
  officialWebsite: string;
  /** Official download URL if known — never from ad mirrors. */
  officialDownloadUrl: string | null;
  /** Prefer winget id when available. */
  wingetId: string | null;
  packageType: SoftwarePackageType;
  installationMethod: "winget" | "official_installer" | "manual";
  requiredPermissions: string[];
  signaturePolicy: "require" | "prefer" | "none";
  hashPolicy: "require" | "prefer" | "none";
  /** Expected SHA-256 of official installer when known (lowercase hex). */
  sha256: string | null;
  /** Capabilities this software may unlock (needs nouns — not Action ids). */
  capabilityTags: string[];
  trustLevel: SoftwareTrustLevel;
  sourceEvidence: string[];
  metadataVersion: string;
  /** Allowlisted HTTPS hosts for this package's downloads. */
  allowedDownloadHosts: string[];
  /**
   * Paths relative to Program Files / Program Files (x86) / LocalAppData Programs.
   * File names only — never a user-supplied absolute path.
   */
  knownRelativePaths?: string[];
};

/** Catalog / source facts. Authenticode is a separate check and stays false here. */
export type SoftwareVerificationFacts = {
  publisherNamed: boolean;
  officialWebsiteHttps: boolean;
  hostAllowlisted: boolean;
  windowsCompatible: boolean;
  architectureCompatible: boolean;
  licenseKnown: boolean;
  free: boolean;
  hashKnown: boolean;
  /** Publisher string + official HTTPS site in the curated catalog. Not a certificate check. */
  publisherIdentityInCatalog: boolean;
  signatureVerified: false;
  wingetIdWellFormed: boolean;
  eligible: boolean;
  reasons: string[];
};

export type InstalledSoftwareDetection = {
  probed: boolean;
  installed: boolean | null;
  version: string | null;
  publisher: string | null;
  executablePath: string | null;
  source: "winget" | "known_path" | "none" | "not_probed";
  /** False when version or publisher could not be read. Do not treat as a full inventory. */
  complete: boolean;
  evidence: string[];
};

export type LaunchSmokeResult = {
  attempted: boolean;
  ok: boolean;
  detail: string;
};

export type SoftwareTrustDecision = {
  aspect: "publisher_catalog" | "hash" | "signature" | "winget_id" | "user_approval" | "launch";
  state: string;
  reason: string;
};

export type PostInstallCapability = {
  softwareInstalled: boolean;
  hubActionReady: false;
  userTaskReady: false;
  neededTags: string[];
  message: string;
};

export type AcquisitionPhase = {
  id: string;
  status: "completed" | "failed" | "blocked" | "current";
};

export type SoftwareCandidate = SoftwareManifest & {
  matchScore: number;
  matchReasons: string[];
};

export type SoftwareAcquisitionResult = {
  accepted: boolean;
  status: SoftwareLifecycle | "partial" | "unsupported_platform";
  message: string;
  dryRun: boolean;
  dataMode: "fixture" | "live";
  lifecycle: SoftwareLifecycle[];
  query: string;
  category: string | null;
  candidates: Array<{
    softwareId: string;
    name: string;
    publisher: string;
    trustLevel: SoftwareTrustLevel;
    free: boolean;
    wingetId: string | null;
    officialWebsite: string;
    matchScore: number;
  }>;
  selected: {
    softwareId: string;
    name: string;
    publisher: string;
    version: string;
    trustLevel: SoftwareTrustLevel;
    installationMethod: string;
    officialDownloadUrl: string | null;
    wingetId: string | null;
  } | null;
  download: {
    attempted: boolean;
    ok: boolean;
    url: string | null;
    path: string | null;
    bytes: number;
    sha256: string | null;
    sha256Matched: boolean | null;
    https: boolean;
    hostAllowlisted: boolean;
    detail: string;
    signatureStatus: "not_checked" | "signed" | "unsigned" | "mismatch" | "unavailable" | null;
  } | null;
  install: {
    attempted: boolean;
    ok: boolean;
    method: string | null;
    exitCode: number | null;
    installed: boolean;
    launchVerified: boolean;
    detail: string;
  } | null;
  /** Install alone never completes the user's creative/work request. */
  userTaskCompleted: false;
  warnings: string[];
  blockedReason: string | null;
  verification?: SoftwareVerificationFacts | null;
  detection?: InstalledSoftwareDetection | null;
  launch?: LaunchSmokeResult | null;
  capability?: PostInstallCapability;
  trust?: SoftwareTrustDecision[];
  phases?: AcquisitionPhase[];
};
