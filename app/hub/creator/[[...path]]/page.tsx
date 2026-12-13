import { CreatorHubEmbed } from "@/components/hub/creator-hub-embed";

type PageProps = {
  params: Promise<{ path?: string[] }>;
};

/** Creator Hub — hub.rimvio.com을 rimvio.com 사이드바 안에 embed */
export default async function CreatorHubEmbedPage({ params }: PageProps) {
  const { path } = await params;
  return <CreatorHubEmbed segments={path} />;
}