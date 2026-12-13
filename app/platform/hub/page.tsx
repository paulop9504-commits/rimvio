import type { Metadata } from "next";
import { HubBrowser } from "@/components/action-platform/hub-browser";

export const metadata: Metadata = { title: "Hub" };

export default function PlatformHubPage() {
  return <HubBrowser />;
}
