import { CLIP_STATUS_META } from "@/lib/constants";
import type { ClipStatus } from "@/lib/types";

interface StatusBadgeProps {
  status: ClipStatus;
}

export function StatusBadge({ status }: StatusBadgeProps) {
  const meta = CLIP_STATUS_META[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded border px-2 py-0.5 font-mono text-[11px] font-medium ${meta.className}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${meta.dotClassName}`} />
      {meta.label}
    </span>
  );
}
