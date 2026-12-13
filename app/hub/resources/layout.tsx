import type { ReactNode } from "react";
import { HubProductShell } from "@/components/hub/hub-product-chrome";

export default function HubResourcesLayout({ children }: { children: ReactNode }) {
  return <HubProductShell>{children}</HubProductShell>;
}
