import { memo, useMemo, useState } from "react";
import {
  CheckCircle2,
  Clock,
  Navigation,
  Search,
  Send,
  Truck,
} from "lucide-react";
import type { DispatchStatus, RescueRecommendation, RiskLevel } from "../types/disaster";
import { RiskBadge } from "./RiskBadge";

interface RescueDispatchViewProps {
  recommendations: RescueRecommendation[];
  onUpdateStatus: (id: string, nextStatus: DispatchStatus) => void;
  incidentTitle: string;
}

const NEXT_STATUS: Record<DispatchStatus, DispatchStatus | null> = {
  Recommended: "Dispatched",
  Dispatched: "En Route",
  "En Route": "Completed",
  Completed: null,
};

const ACTION_LABEL: Record<DispatchStatus, string> = {
  Recommended: "Dispatch Unit",
  Dispatched: "Mark En Route",
  "En Route": "Mark Completed",
  Completed: "Completed",
};

export const RescueDispatchView = memo(function RescueDispatchView({
  recommendations,
  onUpdateStatus,
  incidentTitle,
}: RescueDispatchViewProps) {
  const [priorityFilter, setPriorityFilter] = useState<"All" | RiskLevel>("All");
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    return recommendations.filter((rec) => {
      const matchesPriority =
        priorityFilter === "All" || rec.priority === priorityFilter;
      const q = query.trim().toLowerCase();
      const matchesQuery =
        !q ||
        rec.title.toLowerCase().includes(q) ||
        rec.targetLocationName.toLowerCase().includes(q) ||
        rec.assignedUnit.toLowerCase().includes(q);
      return matchesPriority && matchesQuery;
    });
  }, [recommendations, priorityFilter, query]);

  const counts = useMemo(() => {
    return {
      total: recommendations.length,
      active: recommendations.filter(
        (r) => r.dispatchStatus === "Dispatched" || r.dispatchStatus === "En Route"
      ).length,
      completed: recommendations.filter((r) => r.dispatchStatus === "Completed").length,
    };
  }, [recommendations]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
        <div>
          <h2 className="text-xl font-semibold text-slate-100">
            Emergency Rescue Recommendations &amp; Dispatch
          </h2>
          <p className="text-sm text-slate-400 mt-1">
            {incidentTitle} ·{" "}
            <span className="font-mono tabular-nums">
              {counts.active} Active · {counts.completed}/{counts.total} Completed
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              type="text"
              aria-label="Filter rescue directives by sector or unit"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter sector or unit..."
              className="pl-8 pr-3 py-1.5 text-xs rounded-lg bg-[#0F1623] border border-slate-800 text-slate-200 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
            />
          </div>

          <div className="flex items-center gap-1 p-1 rounded-lg bg-[#0F1623] border border-slate-800">
            {(["All", "High", "Medium", "Low"] as const).map((tier) => (
              <button
                key={tier}
                type="button"
                aria-pressed={priorityFilter === tier}
                onClick={() => setPriorityFilter(tier)}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                  priorityFilter === tier
                    ? "bg-blue-600 text-white"
                    : "text-slate-400 hover:text-slate-100"
                }`}
              >
                {tier === "All" ? "All Tiers" : `${tier} Risk`}
              </button>
            ))}
          </div>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="bg-[#0F1623] border border-slate-800/80 rounded-xl p-10 text-center">
          <p className="text-sm font-medium text-slate-300">
            No rescue directives match the current filter.
          </p>
          <button
            type="button"
            onClick={() => {
              setPriorityFilter("All");
              setQuery("");
            }}
            className="mt-3 px-4 py-2 text-xs font-medium rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 transition-colors"
          >
            Reset Filters
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map((rec) => {
            const next = NEXT_STATUS[rec.dispatchStatus];
            const statusColor =
              rec.dispatchStatus === "Completed"
                ? "text-emerald-400"
                : rec.dispatchStatus === "En Route"
                ? "text-blue-400"
                : rec.dispatchStatus === "Dispatched"
                ? "text-amber-400"
                : "text-slate-400";

            return (
              <div
                key={rec.id}
                className="bg-[#0F1623] border border-slate-800/80 rounded-xl p-5 space-y-4"
              >
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <RiskBadge level={rec.priority} suffix="Priority" />
                      <span className="text-xs text-slate-400">
                        Target: <strong className="text-slate-200 font-medium">{rec.targetLocationName}</strong>
                      </span>
                      <span className="text-slate-600" aria-hidden="true">·</span>
                      <span className="text-xs text-slate-400">
                        Origin: {rec.assignedCentreName}
                      </span>
                    </div>
                    <h3 className="text-base font-semibold text-slate-100">
                      {rec.title}
                    </h3>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 shrink-0">
                    <div className="text-right mr-2">
                      <div className="text-xs font-medium text-slate-200 flex items-center gap-1.5 justify-end">
                        <Truck className="w-3.5 h-3.5 text-slate-400" />
                        <span>{rec.assignedUnit}</span>
                      </div>
                      <div className="text-xs font-mono tabular-nums text-slate-400 mt-0.5 flex items-center gap-2 justify-end">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          ETA {rec.etaMinutes} min
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className={statusColor}>{rec.dispatchStatus}</span>
                      </div>
                    </div>

                    {next ? (
                      <button
                        type="button"
                        onClick={() => onUpdateStatus(rec.id, next)}
                        className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition-colors whitespace-nowrap shrink-0"
                      >
                        {rec.dispatchStatus === "Recommended" ? (
                          <Send className="w-3.5 h-3.5" />
                        ) : (
                          <Navigation className="w-3.5 h-3.5" />
                        )}
                        <span>{ACTION_LABEL[rec.dispatchStatus]}</span>
                      </button>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 whitespace-nowrap shrink-0">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Completed</span>
                      </span>
                    )}
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-800/70">
                  <div className="text-xs font-medium text-slate-400 mb-2">
                    Operational Action Steps
                  </div>
                  <ol className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    {rec.actionSteps.map((step, i) => (
                      <li
                        key={i}
                        className="flex items-start gap-2.5 text-xs text-slate-300 leading-relaxed"
                      >
                        <span className="font-mono tabular-nums text-blue-400 shrink-0 mt-0.5">
                          0{i + 1}.
                        </span>
                        <span>{step}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
});
