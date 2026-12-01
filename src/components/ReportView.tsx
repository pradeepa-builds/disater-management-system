import { memo, useState } from "react";
import { Check, Copy, Download, FileCode2, FileJson, FileText } from "lucide-react";
import type { DisasterAssessment } from "../types/disaster";
import { buildHtmlDossier, buildMarkdownReport } from "../utils/reportBuilders";
import { RiskBadge } from "./RiskBadge";

interface ReportViewProps {
  assessment: DisasterAssessment;
}

function triggerDownload(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export const ReportView = memo(function ReportView({ assessment }: ReportViewProps) {
  const [copied, setCopied] = useState(false);

  const handleDownloadHtml = () => {
    const html = buildHtmlDossier(assessment);
    triggerDownload(
      `${assessment.incidentCode.toLowerCase()}-assessment-report.html`,
      html,
      "text/html;charset=utf-8"
    );
  };

  const handleDownloadMarkdown = () => {
    const md = buildMarkdownReport(assessment);
    triggerDownload(
      `${assessment.incidentCode.toLowerCase()}-briefing.md`,
      md,
      "text/markdown;charset=utf-8"
    );
  };

  const handleDownloadJson = () => {
    triggerDownload(
      `${assessment.incidentCode.toLowerCase()}-telemetry.json`,
      JSON.stringify(assessment, null, 2),
      "application/json;charset=utf-8"
    );
  };

  const handleCopySummary = async () => {
    try {
      const md = buildMarkdownReport(assessment);
      await navigator.clipboard.writeText(md);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback if clipboard permissions are unavailable in embedded context
      handleDownloadMarkdown();
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
        <div>
          <h2 className="text-xl font-semibold text-slate-100">
            Downloadable Disaster Assessment Report
          </h2>
          <p className="text-sm text-slate-400 mt-1">
            {assessment.incidentCode} · {assessment.title} ·{" "}
            {assessment.isDemo ? "Demo Data" : "Live Analysis"}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleCopySummary}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg bg-[#0F1623] border border-slate-700 hover:border-slate-500 text-slate-200 transition-colors whitespace-nowrap shrink-0"
          >
            {copied ? (
              <Check className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            <span>{copied ? "Copied Briefing" : "Copy Briefing"}</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadJson}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg bg-[#0F1623] border border-slate-700 hover:border-slate-500 text-slate-200 transition-colors whitespace-nowrap shrink-0"
          >
            <FileJson className="w-3.5 h-3.5 text-amber-400" />
            <span>Download JSON</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadMarkdown}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg bg-[#0F1623] border border-slate-700 hover:border-slate-500 text-slate-200 transition-colors whitespace-nowrap shrink-0"
          >
            <FileText className="w-3.5 h-3.5 text-blue-400" />
            <span>Download Markdown</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadHtml}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download Full Report (.html)</span>
          </button>
        </div>
      </div>

      {/* Report Document Preview */}
      <div className="bg-[#0F1623] border border-slate-800/80 rounded-xl p-6 md:p-8 space-y-8">
        <div className="flex flex-col md:flex-row md:items-start justify-between gap-4 pb-6 border-b border-slate-800/80">
          <div>
            <div className="flex items-center gap-2 text-xs font-mono text-slate-400">
              <FileCode2 className="w-3.5 h-3.5 text-blue-400" />
              <span>{assessment.incidentCode}</span>
              <span aria-hidden="true">·</span>
              <span>{assessment.isDemo ? "Demo Data" : "Live Gemini Vision"}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                {new Date(assessment.analyzedAt).toUTCString()}
              </span>
            </div>
            <h3 className="text-2xl font-semibold text-slate-100 mt-2">
              {assessment.title}
            </h3>
            <p className="text-sm text-slate-400 mt-1">
              {assessment.disasterType} · {assessment.regionName}
            </p>
          </div>
          <div className="flex flex-col items-start md:items-end gap-1.5">
            <RiskBadge level={assessment.overallRisk} size="md" />
            <div className="text-xs font-mono tabular-nums text-slate-400">
              Composite Severity Index: {assessment.overallSeverityIndex}/100
            </div>
          </div>
        </div>

        <div>
          <h4 className="text-xs font-medium text-slate-400 mb-2">
            Executive Situation Summary
          </h4>
          <p className="text-sm text-slate-200 leading-relaxed max-w-4xl">
            {assessment.executiveSummary}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {[
            { label: "Flood Assessment", domain: assessment.floodDamage },
            { label: "Building Damage", domain: assessment.buildingDamage },
            { label: "Road Damage", domain: assessment.roadDamage },
          ].map(({ label, domain }) => (
            <div
              key={label}
              className="p-4 rounded-lg bg-[#080C14] border border-slate-800 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-slate-100">{label}</span>
                <RiskBadge level={domain.riskLevel} />
              </div>
              <div className="text-2xl font-semibold font-mono tabular-nums text-slate-100">
                {domain.severityScore}
                <span className="text-xs font-normal text-slate-400"> / 100</span>
              </div>
              <div className="text-xs text-slate-400">{domain.statusLabel}</div>
              <ul className="space-y-1.5 pt-2 border-t border-slate-800/80 text-xs text-slate-300">
                {domain.observations.map((obs, idx) => (
                  <li key={idx} className="leading-relaxed">
                    • {obs}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <div className="space-y-3">
          <h4 className="text-xs font-medium text-slate-400">
            Priority Rescue Directives Summary
          </h4>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="py-2.5 pr-4 font-medium">Priority</th>
                  <th className="py-2.5 pr-4 font-medium">Directive</th>
                  <th className="py-2.5 pr-4 font-medium">Target Sector</th>
                  <th className="py-2.5 pr-4 font-medium">Assigned Unit</th>
                  <th className="py-2.5 pr-4 font-medium text-right">ETA</th>
                  <th className="py-2.5 font-medium text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {assessment.rescueRecommendations.map((rec) => (
                  <tr key={rec.id} className="text-slate-200">
                    <td className="py-3 pr-4">
                      <RiskBadge level={rec.priority} suffix="" />
                    </td>
                    <td className="py-3 pr-4 font-medium">{rec.title}</td>
                    <td className="py-3 pr-4 text-slate-400">
                      {rec.targetLocationName}
                    </td>
                    <td className="py-3 pr-4 text-slate-300">{rec.assignedUnit}</td>
                    <td className="py-3 pr-4 text-right font-mono tabular-nums">
                      {rec.etaMinutes}m
                    </td>
                    <td className="py-3 text-right text-slate-300">
                      {rec.dispatchStatus}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
});
