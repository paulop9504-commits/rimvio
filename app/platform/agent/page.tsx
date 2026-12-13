import type { Metadata } from "next";
import { AgentConsole } from "@/components/action-platform/agent-console";

export const metadata: Metadata = { title: "Agent" };

export default function PlatformAgentPage() {
  return <AgentConsole />;
}
