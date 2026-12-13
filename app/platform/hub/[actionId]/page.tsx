import type { Metadata } from "next";
import { HubDetail } from "@/components/action-platform/hub-detail";

export const metadata: Metadata = { title: "Action" };

type Params = { params: Promise<{ actionId: string }> };

export default async function PlatformActionPage({ params }: Params) {
  const { actionId } = await params;
  return <HubDetail actionId={decodeURIComponent(actionId)} />;
}
