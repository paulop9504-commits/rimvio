import type { Metadata } from "next";
import { StudioHome } from "@/components/action-platform/studio-home";

export const metadata: Metadata = { title: "Studio" };

export default function PlatformStudioPage() {
  return <StudioHome />;
}
