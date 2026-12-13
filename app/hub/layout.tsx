import type { ReactNode } from "react";
import { HubProductShell } from "@/components/hub/hub-product-chrome";

export default function HubLayout({ children }: { children: ReactNode }) {
  return <HubProductShell>{children}</HubProductShell>;
}
