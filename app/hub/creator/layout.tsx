import type { ReactNode } from "react";
import { HubProductShell } from "@/components/hub/hub-product-chrome";

export default function HubCreatorLayout({ children }: { children: ReactNode }) {
  return <HubProductShell>{children}</HubProductShell>;
}
