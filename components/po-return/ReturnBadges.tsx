"use client";

import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { PoReturnReason, PoReturnStatus, PoReturnSummary } from "@/type";
import {
  PO_RETURN_REASON_LABELS,
  PO_RETURN_REASONS,
  PO_RETURN_STATUS_COLORS,
  poReturnBadges,
} from "@/lib/poReturn";
import { formatCurrency, cn } from "@/lib/utils";
import { Undo2 } from "lucide-react";

/** Label retur PO (§5.1) - dari purchase_orders.return_summary, tanpa join. */
export function PoReturnBadges({
  summary,
  className,
  compact,
}: {
  summary: PoReturnSummary | null | undefined;
  className?: string;
  compact?: boolean;
}) {
  const badges = poReturnBadges(summary, (n) => formatCurrency(n));
  if (!badges.length) return null;
  return (
    <span className={cn("inline-flex flex-wrap items-center gap-1", className)}>
      {badges.map((b) => (
        <Tooltip key={b.key}>
          <TooltipTrigger asChild>
            <Badge variant="outline" className={cn("gap-1 font-medium", compact && "px-1.5 py-0 text-[10px]", b.className)}>
              <Undo2 className={compact ? "h-2.5 w-2.5" : "h-3 w-3"} />
              {b.label}
            </Badge>
          </TooltipTrigger>
          {b.tooltip && (
            <TooltipContent className="max-w-xs whitespace-pre-line text-xs">{b.tooltip}</TooltipContent>
          )}
        </Tooltip>
      ))}
    </span>
  );
}

export function ReturnStatusBadge({ status, className }: { status: PoReturnStatus; className?: string }) {
  return (
    <Badge variant="outline" className={cn("font-medium", PO_RETURN_STATUS_COLORS[status], className)}>
      {status}
    </Badge>
  );
}

export function ReturnReasonBadge({ reason }: { reason: PoReturnReason }) {
  return (
    <Badge variant="secondary" className="font-normal">
      {PO_RETURN_REASON_LABELS[reason] || reason}
    </Badge>
  );
}

/** Pilihan alasan (segmented). */
export function ReturnReasonPicker({
  value,
  onChange,
  disabled,
}: {
  value: PoReturnReason | "";
  onChange: (value: PoReturnReason) => void;
  disabled?: boolean;
}) {
  return (
    <div role="radiogroup" aria-label="Alasan retur" className="flex flex-wrap gap-1.5">
      {PO_RETURN_REASONS.map((r) => (
        <button
          key={r.value}
          type="button"
          role="radio"
          aria-checked={value === r.value}
          disabled={disabled}
          onClick={() => onChange(r.value)}
          className={cn(
            "rounded-md border px-2.5 py-1 text-xs font-medium transition-colors",
            value === r.value
              ? "border-primary bg-primary text-primary-foreground"
              : "bg-background hover:bg-muted",
          )}
        >
          {r.label}
        </button>
      ))}
    </div>
  );
}
