import { ResourceWorkspaceClient } from "@/components/hub/resources/resource-workspace-client";

export default async function HubResourceDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <ResourceWorkspaceClient id={id} />;
}
