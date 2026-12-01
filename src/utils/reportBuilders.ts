import type { DisasterAssessment, RiskLevel } from "../types/disaster";

const ALLOWED_RISK_CLASSES = new Set<RiskLevel>(["High", "Medium", "Low"]);

function safeRiskClass(level: RiskLevel): RiskLevel {
  return ALLOWED_RISK_CLASSES.has(level) ? level : "Medium";
}

export function escapeHtmlText(text: string): string {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function buildMarkdownReport(a: DisasterAssessment): string {
  const coordLabel =
    a.isDemo || a.coordinateSource === "demo"
      ? "Demo Coordinates"
      : a.coordinateSource === "supplied"
      ? "Supplied GPS"
      : "AI-Estimated";

  const lines = [
    `# DisasterAI Assessment Report — ${a.title}`,
    ``,
    `- **Incident Code:** ${a.incidentCode}`,
    `- **Data Classification:** ${a.isDemo ? "Demo Data" : "Live Gemini Vision Analysis"}`,
    `- **Analyzed At:** ${a.analyzedAt}`,
    `- **Region:** ${a.regionName} (${coordLabel}: ${a.centerCoordinates.lat.toFixed(4)}, ${a.centerCoordinates.lng.toFixed(4)})`,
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
  const overallClass = safeRiskClass(a.overallRisk);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>DisasterAI Report — ${escapeHtmlText(a.incidentCode)}</title>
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
    <strong>${escapeHtmlText(a.title)}</strong> &middot; ${escapeHtmlText(a.incidentCode)} &middot; ${a.isDemo ? "Demo Data" : "Live Analysis"} &middot; ${escapeHtmlText(a.regionName)} &middot; <span class="badge ${overallClass}">${overallClass} Risk (${a.overallSeverityIndex}/100)</span>
  </div>
  <h2>Executive Summary</h2>
  <p>${escapeHtmlText(a.executiveSummary)}</p>

  <h2>Damage Assessment Breakdown</h2>
  <div class="grid">
    ${[
      { label: "Flood Assessment", d: a.floodDamage },
      { label: "Building Damage", d: a.buildingDamage },
      { label: "Road Damage", d: a.roadDamage },
    ]
      .map(({ label, d }) => {
        const domainClass = safeRiskClass(d.riskLevel);
        return `
      <div class="box">
        <div><strong>${escapeHtmlText(label)}</strong></div>
        <div style="margin:6px 0;"><span class="badge ${domainClass}">${domainClass} Risk</span> &nbsp; <strong>${d.severityScore}/100</strong></div>
        <div style="font-size:12px;color:#475569;">${escapeHtmlText(d.statusLabel)}</div>
        <ul style="padding-left:16px;font-size:12px;margin-top:8px;">
          ${d.observations.map((o) => `<li>${escapeHtmlText(o)}</li>`).join("")}
        </ul>
      </div>`;
      })
      .join("")}
  </div>

  <h2>Coordinated AI Agents</h2>
  <table>
    <thead><tr><th>Agent</th><th>Summary</th><th>Confidence</th></tr></thead>
    <tbody>
      ${a.agents
        .map(
          (ag) =>
            `<tr><td><strong>${escapeHtmlText(ag.name)}</strong></td><td>${escapeHtmlText(ag.summary)}</td><td>${ag.confidence}%</td></tr>`
        )
        .join("")}
    </tbody>
  </table>

  <h2>Affected Locations &amp; Rescue Directives</h2>
  <table>
    <thead><tr><th>Sector</th><th>Risk</th><th>Assigned Unit</th><th>Recommended Rescue Action</th><th>Status</th></tr></thead>
    <tbody>
      ${a.rescueRecommendations
        .map((r) => {
          const prioClass = safeRiskClass(r.priority);
          return `<tr><td>${escapeHtmlText(r.targetLocationName)}</td><td><span class="badge ${prioClass}">${prioClass}</span></td><td>${escapeHtmlText(r.assignedUnit)}</td><td>${escapeHtmlText(r.title)}</td><td>${escapeHtmlText(r.dispatchStatus)}</td></tr>`;
        })
        .join("")}
    </tbody>
  </table>
</body>
</html>`;
}
