import type { Metadata } from "next";
import { StudioIde } from "@/components/action-platform/studio/StudioIde";

export const metadata: Metadata = { title: "Studio" };

type Params = { params: Promise<{ projectId: string }> };

export default async function PlatformStudioProjectPage({ params }: Params) {
  const { projectId } = await params;
  return <StudioIde projectId={projectId} />;
}
