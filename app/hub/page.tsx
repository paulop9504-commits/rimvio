import { HubCreatorIngressPage } from "@/components/hub/hub-creator-ingress-page";

export const metadata = {
  title: "Creator Hub — 도메인 학습 · 시험 · 게시",
  description: "사이트를 학습하고, 시험하고, 게시하는 Rimvio Creator Hub",
};

/** Creator Hub 진입 (실제 Hub는 hub.rimvio.com). Experience OS는 /hub/create. */
export default function HubPage() {
  return <HubCreatorIngressPage />;
}
