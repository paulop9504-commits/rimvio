import { CreatorNativeShell } from "@/components/hub/creator/CreatorNativeShell";

type PageProps = {
  params: Promise<{ path?: string[] }>;
};

/** Local Creator Hub — no hub.rimvio.com iframe. */
export default async function CreatorHubNativePage({ params }: PageProps) {
  const { path } = await params;
  return <CreatorNativeShell segments={path} />;
}
