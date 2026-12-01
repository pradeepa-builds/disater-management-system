import { useState } from "react";
import { Check, Copy, Download, FileCode2, FileJson, FileText } from "lucide-react";
import type { DisasterAssessment } from "../types/disaster";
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

export function buildMarkdownReport(a: DisasterAssessment): string {
  const lines = [
    `# DisasterAI Assessment Report — ${a.title}`,
    ``,
    `- **Incident Code:** ${a.incidentCode}`,
    `- **Data Classification:** ${a.isDemo ? "Demo Data" : "Live Gemini Vision Analysis"}`,
    `- **Analyzed At:** ${a.analyzedAt}`,
    `- **Region:** ${a.regionName} (${a.centerCoordinates.lat.toFixed(4)}, ${a.centerCoordinates.lng.toFixed(4)})`,
    `- **Disaster Type:** ${a.disasterType}`,
    `- **Overall Risk Classification:** ${a.overallRisk} Risk (Severity Index: ${a.overallSeverityIndex}/100)`,
    ``,
    `## Executive Summary`,
    a.executiveSummary,
    ``,
    `## Infrastructure & Hazard Damage Assessment`,
    `### 1. Flood Assessment — ${a.floodDamage.riskLevel} Risk (${a.floodDamage.severityScore}/100 · ${a.floodDamage.statusLabel})`,
    ...a.floodDamage.metrics.map((m) => `- **${m.label}:** ${m.value}`),
    ...a.floodDamage.observations.map((o) => `- ${o}`),
    ``,
    `### 2. Building Structural Assessment — ${a.buildingDamage.riskLevel} Risk (${a.buildingDamage.severityScore}/100 · ${a.buildingDamage.statusLabel})`,
    ...a.buildingDamage.metrics.map((m) => `- **${m.label}:** ${m.value}`),
    ...a.buildingDamage.observations.map((o) => `- ${o}`),
    ``,
    `### 3. Road & Corridor Assessment — ${a.roadDamage.riskLevel} Risk (${a.roadDamage.severityScore}/100 · ${a.roadDamage.statusLabel})`,
    ...a.roadDamage.metrics.map((m) => `- **${m.label}:** ${m.value}`),
    ...a.roadDamage.observations.map((o) => `- ${o}`),
    ``,
    `## Five Coordinated AI Agent Findings`,
    ...a.agents.flatMap((ag) => [
      `### 0${ag.order}. ${ag.name} (${ag.confidence}% confidence)`,
      `${ag.summary}`,
      ...ag.findings.map((f) => `- ${f}`),
      ``,
    ]),
    `## Affected Locations`,
    ...a.affectedLocations.map(
      (l) =>
        `- **${l.sectorCode} ${l.name}** [${l.riskLevel} Risk · ${l.hazardType} · Access: ${l.accessStatus} · Est. Affected: ${l.estimatedAffected}] — ${l.description}`
    ),
    ``,
    `## Emergency Centres`,
    ...a.emergencyCentres.map(
      (c) =>
        `- **${c.name}** (${c.type} · ${c.status} · ${c.distanceKm} · ${c.availableUnits} Units Ready)`
    ),
    ``,
    `## Emergency Rescue Recommendations`,
    ...a.rescueRecommendations.flatMap((r, idx) => [
      `### ${idx + 1}. ${r.title} [${r.priority} Priority · Status: ${r.dispatchStatus}]`,
      `- **Target:** ${r.targetLocationName}`,
      `- **Unit / Hub:** ${r.assignedUnit} from ${r.assignedCentreName} (ETA ${r.etaMinutes} min)`,
      ...r.actionSteps.map((s) => `  - ${s}`),
      ``,
    ]),
  ];
  return lines.join("\n");
}

export function buildHtmlDossier(a: DisasterAssessment): string {
  const escape = (s: string) =>
    s
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>DisasterAI Report — ${escape(a.incidentCode)}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; max-width: 920px; margin: 40px auto; padding: 0 24px; line-height: 1.55; }
  h1, h2, h3 { margin-top: 28px; color: #0f172a; }
  h1 { font-size: 24px; border-bottom: 2px solid #0f172a; padding-bottom: 10px; margin-top: 0; }
  .meta { font-size: 13px; color: #475569; margin-bottom: 20px; }
  .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; margin: 18px 0; }
  .box { border: 1px solid #cbd5e1; border-radius: 8px; padding: 14px; background: #f8fafc; }
  .badge { display: inline-block; padding: 2px 8px; border-radius: 4px; font-size: 12px; font-weight: 600; }
  .High { background: #fee2e2; color: #b91c1c; }
  .Medium { background: #fef3c7; color: #b45309; }
  .Low { background: #dcfce7; color: #15803d; }
  table { width: 100%; border-collapse: collapse; margin-top: 12px; font-size: 13px; }
  th, td { border: 1px solid #cbd5e1; padding: 8px 10px; text-align: left; }
  th { background: #f1f5f9; }
</style>
</head>
<body>
  <h1>DisasterAI Emergency Assessment Report</h1>
  <div class="meta">
    <strong>${escape(a.title)}</strong> &middot; ${escape(a.incidentCode)} &middot; ${a.isDemo ? "Demo Data" : "Live Analysis"} &middot; ${escape(a.regionName)} &middot; <span class="badge ${a.overallRisk}">${a.overallRisk} Risk (${a.overallSeverityIndex}/100)</span>
  </div>
  <h2>Executive Summary</h2>
  <p>${escape(a.executiveSummary)}</p>

  <h2>Damage Assessment Breakdown</h2>
  <div class="grid">
    ${[
      { label: "Flood Assessment", d: a.floodDamage },
      { label: "Building Damage", d: a.buildingDamage },
      { label: "Road Damage", d: a.roadDamage },
    ]
      .map(
        ({ label, d }) => `
      <div class="box">
        <div><strong>${label}</strong></div>
        <div style="margin:6px 0;"><span class="badge ${d.riskLevel}">${d.riskLevel} Risk</span> &nbsp; <strong>${d.severityScore}/100</strong></div>
        <div style="font-size:12px;color:#475569;">${escape(d.statusLabel)}</div>
        <ul style="padding-left:16px;font-size:12px;margin-top:8px;">
          ${d.observations.map((o) => `<li>${escape(o)}</li>`).join("")}
        </ul>
      </div>`
      )
      .join("")}
  </div>

  <h2>Coordinated AI Agents</h2>
  <table>
    <thead><tr><th>Agent</th><th>Summary</th><th>Confidence</th></tr></thead>
    <tbody>
      ${a.agents
        .map(
          (ag) =>
            `<tr><td><strong>${escape(ag.name)}</strong></td><td>${escape(ag.summary)}</td><td>${ag.confidence}%</td></tr>`
        )
        .join("")}
    </tbody>
  </table>

  <h2>Affected Locations &amp; Rescue Directives</h2>
  <table>
    <thead><tr><th>Sector</th><th>Risk</th><th>Access</th><th>Recommended Rescue Action</th><th>Status</th></tr></thead>
    <tbody>
      ${a.rescueRecommendations
        .map(
          (r) =>
            `<tr><td>${escape(r.targetLocationName)}</td><td><span class="badge ${r.priority}">${r.priority}</span></td><td>${escape(r.assignedUnit)}</td><td>${escape(r.title)}</td><td>${escape(r.dispatchStatus)}</td></tr>`
        )
        .join("")}
    </tbody>
  </table>
</body>
</html>`;
}

export function ReportView({ assessment }: ReportViewProps) {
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
    const md = buildMarkdownReport(assessment);
    await navigator.clipboard.writeText(md);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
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
                <span className="text-xs font-normal text-slate-500"> / 100</span>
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
}
