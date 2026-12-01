import { memo, useState } from "react";
import {
  Bot,
  Compass,
  Eye,
  Layers,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Siren,
} from "lucide-react";
import type { AgentExecution, AgentId } from "../types/disaster";

interface AgentPipelineViewProps {
  agents: AgentExecution[];
  isAnalyzing: boolean;
  onRerunActiveImage: () => void;
  incidentTitle: string;
  isDemo: boolean;
}

const AGENT_ICONS: Record<AgentId, typeof Eye> = {
  image_analysis: Eye,
  damage_assessment: Layers,
  geospatial_analysis: Compass,
  prioritisation: ShieldCheck,
  emergency_response: Siren,
};

export const AgentPipelineView = memo(function AgentPipelineView({
  agents,
  isAnalyzing,
  onRerunActiveImage,
  incidentTitle,
  isDemo,
}: AgentPipelineViewProps) {
  const [selectedId, setSelectedId] = useState<AgentId>(
    agents[0]?.id || "image_analysis"
  );

  const selectedAgent =
    agents.find((a) => a.id === selectedId) || agents[0];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
        <div>
          <h2 className="text-xl font-semibold text-slate-100">
            Five-Agent Coordinated Pipeline
          </h2>
          <p className="text-sm text-slate-400 mt-1">
            {incidentTitle} · {isDemo ? "Demo Data Trace" : "Live Gemini Vision Trace"}
          </p>
        </div>
        <button
          type="button"
          onClick={onRerunActiveImage}
          disabled={isAnalyzing}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-500 disabled:bg-blue-600/50 text-white transition-colors whitespace-nowrap shrink-0"
        >
          {isAnalyzing ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <RefreshCw className="w-3.5 h-3.5" />
          )}
          <span>
            {isAnalyzing ? "Running Agents..." : "Run Live Gemini Agents on This Image"}
          </span>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div
          className="lg:col-span-5 space-y-2.5"
          role="tablist"
          aria-label="Coordinated AI Agents"
        >
          {agents.map((agent) => {
            const Icon = AGENT_ICONS[agent.id] || Bot;
            const isSelected = selectedAgent?.id === agent.id;
            return (
              <button
                key={agent.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => setSelectedId(agent.id)}
                className={`w-full text-left p-4 rounded-xl border transition-colors ${
                  isSelected
                    ? "bg-[#151E2E] border-blue-500/50"
                    : "bg-[#0F1623] border-slate-800/80 hover:border-slate-700"
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div
                      className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 ${
                        isSelected
                          ? "bg-blue-500/15 border-blue-500/40 text-blue-300"
                          : "bg-slate-800/70 border-slate-700/80 text-slate-300"
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-mono tabular-nums text-slate-400">
                          0{agent.order}
                        </span>
                        <h3 className="text-sm font-semibold text-slate-100">
                          {agent.name}
                        </h3>
                      </div>
                      <p className="text-xs text-slate-400 mt-0.5">{agent.role}</p>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <span
                      className={`text-[11px] font-medium ${
                        agent.status === "completed"
                          ? "text-emerald-400"
                          : agent.status === "running"
                          ? "text-blue-400"
                          : agent.status === "error"
                          ? "text-red-400"
                          : "text-slate-400"
                      }`}
                    >
                      {agent.status === "completed"
                        ? "Completed"
                        : agent.status === "running"
                        ? "Running"
                        : agent.status === "error"
                        ? "Error"
                        : "Queued"}
                    </span>
                    {agent.durationMs ? (
                      <div className="text-[11px] font-mono tabular-nums text-slate-400 mt-0.5">
                        {(agent.durationMs / 1000).toFixed(2)}s
                      </div>
                    ) : null}
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        <div className="lg:col-span-7" role="tabpanel" aria-label={selectedAgent?.name}>
          {selectedAgent && (
            <div className="bg-[#0F1623] border border-slate-800/80 rounded-xl p-6 space-y-6 h-full">
              <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-800/80">
                <div>
                  <div className="text-xs text-slate-400 font-mono tabular-nums">
                    Agent 0{selectedAgent.order} · {selectedAgent.role}
                  </div>
                  <h3 className="text-lg font-semibold text-slate-100 mt-1">
                    {selectedAgent.name}
                  </h3>
                </div>
                <div className="flex items-center gap-4 text-xs">
                  <div>
                    <div className="text-slate-400">Confidence</div>
                    <div className="font-mono tabular-nums text-sm font-semibold text-slate-100">
                      {selectedAgent.confidence > 0
                        ? `${selectedAgent.confidence}%`
                        : "—"}
                    </div>
                  </div>
                  <div className="h-7 w-px bg-slate-800" />
                  <div>
                    <div className="text-slate-400">Execution Time</div>
                    <div className="font-mono tabular-nums text-sm font-semibold text-slate-100">
                      {selectedAgent.durationMs
                        ? `${(selectedAgent.durationMs / 1000).toFixed(2)}s`
                        : "—"}
                    </div>
                  </div>
                </div>
              </div>

              <div>
                <h4 className="text-xs font-medium text-slate-400 mb-2">
                  Synthesis Output
                </h4>
                <p className="text-sm text-slate-200 leading-relaxed">
                  {selectedAgent.summary || "Awaiting agent execution..."}
                </p>
              </div>

              <div>
                <h4 className="text-xs font-medium text-slate-400 mb-3">
                  Structured Findings &amp; Handoff Evidence
                </h4>
                {selectedAgent.findings.length > 0 ? (
                  <ul className="space-y-2.5">
                    {selectedAgent.findings.map((finding, idx) => (
                      <li
                        key={idx}
                        className="flex items-start gap-3 text-sm text-slate-300 pb-2.5 border-b border-slate-800/60 last:border-b-0 last:pb-0"
                      >
                        <span className="font-mono tabular-nums text-xs text-blue-400 mt-0.5 shrink-0">
                          {String(idx + 1).padStart(2, "0")}.
                        </span>
                        <span className="leading-relaxed">{finding}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-slate-400">
                    Findings will populate once this agent finishes execution.
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
});
