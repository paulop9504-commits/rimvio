/**
 * rimvio.com = Agent (`/`) + Hub (`/hub/*`) on one origin.
 * hub.rimvio.com = certified pipeline API (release-packages · agent/run).
 */

export const RIMVIO_MAIN_AGENT_PUBLIC_ORIGIN = "https://rimvio.com";

/** Creator · Test Lab · Publish · certified Workspace run */
export const RIMVIO_HUB_PUBLIC_ORIGIN = "https://hub.rimvio.com";

export function isRimvioHubHost(hostname: string): boolean {
  const h = hostname.trim().toLowerCase();
  return (
    h === "hub.rimvio.com" ||
    h.endsWith(".rimvio-blank.vercel.app") ||
    h === "localhost" ||
    h === "127.0.0.1"
  );
}

export function isRimvioMainAgentHost(hostname: string): boolean {
  const h = hostname.trim().toLowerCase();
  return (
    h === "rimvio.com" ||
    h === "www.rimvio.com" ||
    (h.endsWith(".vercel.app") && !h.includes("rimvio-blank"))
  );
}
