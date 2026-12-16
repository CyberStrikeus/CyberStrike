import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

import { type Sev, type Status, sevMeta, statusMeta } from "./data";

export function SevBadge({ s, className }: { s: Sev; className?: string }) {
  return (
    <Badge className={cn("gap-1.5 border-transparent font-medium", sevMeta[s].badge, className)}>
      <span className={cn("size-1.5 rounded-full", sevMeta[s].dot)} />
      {s}
    </Badge>
  );
}

export function StatusBadge({ s }: { s: Status }) {
  return (
    <Badge variant="outline" className={cn("bg-transparent font-normal", statusMeta[s].cls)}>
      {statusMeta[s].label}
    </Badge>
  );
}
