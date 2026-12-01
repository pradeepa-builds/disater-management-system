import { memo } from "react";
import { AlertTriangle, CheckCircle2, ShieldAlert } from "lucide-react";
import type { RiskLevel } from "../types/disaster";

interface RiskBadgeProps {
  level: RiskLevel;
  suffix?: string;
  size?: "sm" | "md";
}

export const RiskBadge = memo(function RiskBadge({
  level,
  suffix = "Risk",
  size = "sm",
}: RiskBadgeProps) {
  const styles: Record<RiskLevel, string> = {
    High: "bg-red-500/12 text-red-400 border-red-500/35",
    Medium: "bg-amber-500/12 text-amber-400 border-amber-500/35",
    Low: "bg-emerald-500/12 text-emerald-400 border-emerald-500/35",
  };

  const Icon =
    level === "High"
      ? AlertTriangle
      : level === "Medium"
      ? ShieldAlert
      : CheckCircle2;

  const sizeClasses =
    size === "md"
      ? "px-3 py-1 text-xs gap-1.5"
      : "px-2 py-0.5 text-[11px] gap-1";

  return (
    <span
      className={`inline-flex items-center font-medium rounded border whitespace-nowrap shrink-0 ${styles[level]} ${sizeClasses}`}
    >
      <Icon className={size === "md" ? "w-3.5 h-3.5" : "w-3 h-3"} aria-hidden="true" />
      <span>{suffix ? `${level} ${suffix}` : level}</span>
    </span>
  );
});
