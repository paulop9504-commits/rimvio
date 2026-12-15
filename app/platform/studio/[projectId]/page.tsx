import type { Metadata } from "next";
import { StudioProject } from "@/components/action-platform/studio-project";

export const metadata: Metadata = { title: "Studio" };

type Params = { params: Promise<{ projectId: string }> };

export default async function PlatformStudioProjectPage({ params }: Params) {
  const { projectId } = await params;
  return <StudioProject projectId={projectId} />;
}
