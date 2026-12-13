import { Suspense } from "react";
import { AgentHomeRoute } from "@/components/agent/agent-home-client";

/** Agent home + Hub `/hub` on same origin; `?surface=globe` for 3D globe. */
export default function HomePage() {
  return (
    <Suspense fallback={null}>
      <AgentHomeRoute />
    </Suspense>
  );
}
