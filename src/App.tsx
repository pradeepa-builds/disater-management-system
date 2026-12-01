import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Activity,
  Bot,
  Building2,
  Check,
  ChevronRight,
  Download,
  FileText,
  Layers,
  Loader2,
  Map as MapIcon,
  Menu,
  RefreshCw,
  Route,
  ShieldAlert,
  Siren,
  Upload,
  Waves,
} from "lucide-react";
import { RiskBadge } from "./components/RiskBadge";
import { UploadPanel } from "./components/UploadPanel";
import { DEMO_INCIDENTS } from "./data/demoIncidents";
import { buildHtmlDossier } from "./utils/reportBuilders";
import type {
  ActiveTab,
  AgentExecution,
  DisasterAssessment,
  DispatchStatus,
} from "./types/disaster";

const TacticalMap = lazy(() =>
  import("./components/TacticalMap").then((m) => ({ default: m.TacticalMap }))
);
const AgentPipelineView = lazy(() =>
  import("./components/AgentPipelineView").then((m) => ({
    default: m.AgentPipelineView,
  }))
);
const RescueDispatchView = lazy(() =>
  import("./components/RescueDispatchView").then((m) => ({
    default: m.RescueDispatchView,
  }))
);
const ReportView = lazy(() =>
  import("./components/ReportView").then((m) => ({ default: m.ReportView }))
);

function SectionSkeleton({ heightClass = "h-[360px]", label = "Loading module..." }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={`bg-[#0F1623] border border-slate-800/80 rounded-xl ${heightClass} flex items-center justify-center gap-2.5 text-xs text-slate-400`}
    >
      <Loader2 className="w-4 h-4 animate-spin text-blue-400" />
      <span>{label}</span>
    </div>
  );
}

const INITIAL_LIVE_AGENTS: AgentExecution[] = [
  {
    id: "image_analysis",
    order: 1,
    name: "Image Analysis Agent",
    role: "Multimodal Visual Evidence Extraction",
    status: "idle",
    summary: "",
    findings: [],
    confidence: 0,
  },
  {
    id: "damage_assessment",
    order: 2,
    name: "Damage Assessment Agent",
    role: "Hydrological, Structural & Corridor Scoring",
    status: "idle",
    summary: "",
    findings: [],
    confidence: 0,
  },
  {
    id: "geospatial_analysis",
    order: 3,
    name: "Geospatial Analysis Agent",
    role: "Sector Perimeter & Hub Proximity Mapping",
    status: "idle",
    summary: "",
    findings: [],
    confidence: 0,
  },
  {
    id: "prioritisation",
    order: 4,
    name: "Prioritisation Agent",
    role: "Life-Safety Triage & Risk Classification",
    status: "idle",
    summary: "",
    findings: [],
    confidence: 0,
  },
  {
    id: "emergency_response",
    order: 5,
    name: "Emergency Response Agent",
    role: "Rescue Strategy & Unit Allocation",
    status: "idle",
    summary: "",
    findings: [],
    confidence: 0,
  },
];

const NAV_ITEMS: { id: ActiveTab; label: string; icon: typeof Activity }[] = [
  { id: "overview", label: "Command Overview", icon: Activity },
  { id: "agents", label: "5-Agent Pipeline", icon: Bot },
  { id: "map", label: "Tactical Map", icon: MapIcon },
  { id: "dispatch", label: "Rescue Dispatch", icon: Siren },
  { id: "report", label: "Assessment Report", icon: FileText },
];

export default function App() {
  const [incidents, setIncidents] = useState<DisasterAssessment[]>(DEMO_INCIDENTS);
  const [activeId, setActiveId] = useState<string>(DEMO_INCIDENTS[0].id);
  const [activeTab, setActiveTab] = useState<ActiveTab>("overview");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [liveAgents, setLiveAgents] = useState<AgentExecution[]>(INITIAL_LIVE_AGENTS);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [downloadedFlash, setDownloadedFlash] = useState(false);
  const [statusAnnouncement, setStatusAnnouncement] = useState("");
  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (uploadModalOpen && !isAnalyzing) {
        setUploadModalOpen(false);
      } else if (mobileMenuOpen) {
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [uploadModalOpen, isAnalyzing, mobileMenuOpen]);

  const activeAssessment = useMemo(
    () => incidents.find((inc) => inc.id === activeId) || incidents[0],
    [incidents, activeId]
  );

  const demoIncidents = useMemo(
    () => incidents.filter((inc) => inc.isDemo),
    [incidents]
  );
  const liveIncidents = useMemo(
    () => incidents.filter((inc) => !inc.isDemo),
    [incidents]
  );

  const totalAffectedEstimate = useMemo(
    () =>
      activeAssessment.affectedLocations.reduce(
        (sum, loc) => sum + loc.estimatedAffected,
        0
      ),
    [activeAssessment]
  );

  const handleUpdateDispatchStatus = useCallback(
    (recId: string, nextStatus: DispatchStatus) => {
      setIncidents((prev) =>
        prev.map((inc) => {
          if (inc.id !== activeAssessment.id) return inc;
          return {
            ...inc,
            rescueRecommendations: inc.rescueRecommendations.map((r) =>
              r.id === recId ? { ...r, dispatchStatus: nextStatus } : r
            ),
          };
        })
      );
      setStatusAnnouncement(`Rescue unit status updated to ${nextStatus}.`);
    },
    [activeAssessment.id]
  );

  const handleDispatchFromMap = useCallback(
    (recId: string) => {
      handleUpdateDispatchStatus(recId, "Dispatched");
    },
    [handleUpdateDispatchStatus]
  );

  const handleCancelAnalysis = useCallback(() => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setIsAnalyzing(false);
    setLiveAgents((prev) =>
      prev.map((a) =>
        a.status === "running"
          ? { ...a, status: "idle", summary: "" }
          : a
      )
    );
    setAnalysisError("Analysis canceled by operator.");
    setStatusAnnouncement("Disaster assessment canceled.");
  }, []);

  const handleStartAnalysis = useCallback(
    async (payload: {
      imageBase64: string;
      mimeType: "image/jpeg" | "image/png";
      fileName: string;
      sectorHint: string;
      previewDataUrl: string;
      suppliedCoordinates?: { lat: number; lng: number };
    }) => {
      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      setIsAnalyzing(true);
      setAnalysisError(null);
      setLiveAgents(INITIAL_LIVE_AGENTS.map((a) => ({ ...a })));
      setStatusAnnouncement("Starting 5-agent Gemini disaster assessment.");

      try {
        // Send imageBase64 once without duplicating previewDataUrl over the wire
        const response = await fetch("/api/assess-stream", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            imageBase64: payload.imageBase64,
            mimeType: payload.mimeType,
            fileName: payload.fileName,
            sectorHint: payload.sectorHint,
            suppliedCoordinates: payload.suppliedCoordinates,
          }),
        });

        if (!response.ok || !response.body) {
          throw new Error(`Assessment request failed (HTTP ${response.status}).`);
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let currentEvent = "";

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const lines = buffer.split("\n");
          buffer = lines.pop() || "";

          for (const rawLine of lines) {
            const line = rawLine.trimEnd();
            if (!line) {
              currentEvent = "";
              continue;
            }
            if (line.startsWith("event:")) {
              currentEvent = line.slice(6).trim();
            } else if (line.startsWith("data:")) {
              const jsonText = line.slice(5).trim();
              if (!jsonText) continue;
              const parsed = JSON.parse(jsonText);

              if (currentEvent === "agent_update") {
                const updated = parsed as AgentExecution;
                setLiveAgents((prev) =>
                  prev.map((a) => (a.id === updated.id ? updated : a))
                );
              } else if (currentEvent === "complete") {
                const created = {
                  ...(parsed.assessment as DisasterAssessment),
                  imageUrl:
                    (parsed.assessment as DisasterAssessment).imageUrl ||
                    payload.previewDataUrl,
                };
                setIncidents((prev) => [created, ...prev]);
                setActiveId(created.id);
                setUploadModalOpen(false);
                setActiveTab("overview");
                setStatusAnnouncement(
                  `Assessment complete for ${created.title}. Overall ${created.overallRisk} risk.`
                );
              } else if (currentEvent === "error") {
                throw new Error(parsed.message || "Agent pipeline failed.");
              }
            }
          }
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        setLiveAgents((prev) =>
          prev.map((a) =>
            a.status === "running"
              ? { ...a, status: "error", summary: "Request failed" }
              : a
          )
        );
        const msg =
          err instanceof Error
            ? err.message
            : "Failed to analyze disaster imagery. Check server logs.";
        setAnalysisError(msg);
        setStatusAnnouncement(`Assessment error: ${msg}`);
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
          setIsAnalyzing(false);
        }
      }
    },
    []
  );

  const handleRerunActiveImage = useCallback(async () => {
    if (isAnalyzing) return;
    setAnalysisError(null);
    setUploadModalOpen(true);

    try {
      const res = await fetch(activeAssessment.imageUrl);
      const blob = await res.blob();
      const mimeType: "image/jpeg" | "image/png" =
        blob.type === "image/png" ? "image/png" : "image/jpeg";

      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(new Error("Could not read active image."));
        reader.readAsDataURL(blob);
      });

      await handleStartAnalysis({
        imageBase64: dataUrl,
        mimeType,
        fileName: `${activeAssessment.incidentCode}.jpg`,
        sectorHint: activeAssessment.regionName,
        previewDataUrl: dataUrl,
        suppliedCoordinates:
          activeAssessment.coordinateSource === "supplied"
            ? activeAssessment.centerCoordinates
            : undefined,
      });
    } catch (err) {
      setAnalysisError(
        err instanceof Error
          ? err.message
          : "Could not load image for live re-analysis."
      );
    }
  }, [isAnalyzing, activeAssessment, handleStartAnalysis]);

  const handleQuickDownloadReport = useCallback(() => {
    const html = buildHtmlDossier(activeAssessment);
    const blob = new Blob([html], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${activeAssessment.incidentCode.toLowerCase()}-assessment-report.html`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    setDownloadedFlash(true);
    setStatusAnnouncement("Disaster assessment HTML report downloaded.");
    setTimeout(() => setDownloadedFlash(false), 2000);
  }, [activeAssessment]);

  const activeNavLabel =
    NAV_ITEMS.find((n) => n.id === activeTab)?.label || "Command Overview";

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#0B101B] border-r border-slate-800/80">
      <div className="px-5 py-5 border-b border-slate-800/80">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-blue-600/15 border border-blue-500/40 flex items-center justify-center shrink-0">
            <ShieldAlert className="w-4 h-4 text-blue-400" />
          </div>
          <div>
            <div className="font-display text-base font-bold tracking-tight text-slate-100">
              DisasterAI
            </div>
            <div className="text-[11px] text-slate-400">
              Emergency Command
            </div>
          </div>
        </div>
      </div>

      <nav className="p-3 space-y-1 border-b border-slate-800/80" aria-label="Primary Views">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-current={active ? "page" : undefined}
              onClick={() => {
                setActiveTab(item.id);
                setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                active
                  ? "bg-blue-600/15 text-blue-300 border border-blue-500/30"
                  : "text-slate-400 hover:text-slate-100 hover:bg-slate-800/50 border border-transparent"
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </span>
              {item.id === "agents" && (
                <span className="font-mono tabular-nums text-[11px] text-slate-400">
                  5
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="flex-1 overflow-y-auto p-3 space-y-5">
        {liveIncidents.length > 0 && (
          <div>
            <div className="px-2 mb-2 text-[11px] font-medium text-blue-400">
              Live Gemini Assessments ({liveIncidents.length})
            </div>
            <div className="space-y-1.5">
              {liveIncidents.map((inc) => {
                const isSelected = inc.id === activeAssessment.id;
                return (
                  <button
                    key={inc.id}
                    type="button"
                    onClick={() => {
                      setActiveId(inc.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full text-left px-3 py-2.5 rounded-lg border transition-colors ${
                      isSelected
                        ? "bg-[#151E2E] border-blue-500/40"
                        : "bg-transparent border-slate-800/60 hover:bg-slate-800/40"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-400">
                      <span>{inc.incidentCode}</span>
                      <span
                        className={
                          inc.overallRisk === "High"
                            ? "text-red-400"
                            : inc.overallRisk === "Medium"
                            ? "text-amber-400"
                            : "text-emerald-400"
                        }
                      >
                        {inc.overallRisk}
                      </span>
                    </div>
                    <div className="text-xs font-medium text-slate-200 truncate mt-1">
                      {inc.title}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div>
          <div className="px-2 mb-2 text-[11px] font-medium text-slate-400">
            Demo Data Scenarios
          </div>
          <div className="space-y-1.5">
            {demoIncidents.map((inc) => {
              const isSelected = inc.id === activeAssessment.id;
              return (
                <button
                  key={inc.id}
                  type="button"
                  onClick={() => {
                    setActiveId(inc.id);
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full text-left px-3 py-2.5 rounded-lg border transition-colors ${
                    isSelected
                      ? "bg-[#151E2E] border-blue-500/40"
                      : "bg-transparent border-slate-800/60 hover:bg-slate-800/40"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-400">
                    <span>Demo Data · {inc.incidentCode}</span>
                    <span
                      className={
                        inc.overallRisk === "High"
                          ? "text-red-400"
                          : inc.overallRisk === "Medium"
                          ? "text-amber-400"
                          : "text-emerald-400"
                      }
                    >
                      {inc.overallRisk}
                    </span>
                  </div>
                  <div className="text-xs font-medium text-slate-200 truncate mt-1">
                    {inc.title}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="p-3 border-t border-slate-800/80">
        <button
          type="button"
          onClick={() => {
            setAnalysisError(null);
            setUploadModalOpen(true);
            setMobileMenuOpen(false);
          }}
          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition-colors whitespace-nowrap"
        >
          <Upload className="w-3.5 h-3.5" />
          <span>Upload Disaster Image</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#080C14] text-slate-100">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[60] focus:px-4 focus:py-2 focus:rounded-lg focus:bg-blue-600 focus:text-white focus:text-xs focus:font-medium"
      >
        Skip to main content
      </a>
      <div className="sr-only" aria-live="polite" role="status">
        {statusAnnouncement}
      </div>
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen" aria-label="Command Sidebar">
        {sidebarContent}
      </aside>

      {/* Mobile Sidebar Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-72 max-w-[85vw] h-full">{sidebarContent}</div>
          <button
            type="button"
            aria-label="Close navigation drawer"
            onClick={() => setMobileMenuOpen(false)}
            className="flex-1 bg-black/70"
          />
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Clean Top Header Bar */}
        <header className="sticky top-0 z-30 bg-[#080C14]/90 backdrop-blur-md border-b border-slate-800/80 px-5 lg:px-8 py-3.5">
          <div className="max-w-[1320px] mx-auto flex items-center justify-between gap-6">
            {/* Zone 1 / Breadcrumb */}
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="lg:hidden p-2 -ml-2 rounded-lg text-slate-300 hover:bg-slate-800"
                aria-label="Open navigation menu"
              >
                <Menu className="w-5 h-5" />
              </button>
              <div className="flex items-center gap-2 text-xs text-slate-400 truncate">
                <span className="font-display font-semibold text-slate-100 whitespace-nowrap shrink-0">
                  DisasterAI
                </span>
                <span aria-hidden="true">/</span>
                <span className="whitespace-nowrap shrink-0">{activeNavLabel}</span>
                <span aria-hidden="true" className="hidden sm:inline">/</span>
                <span className="hidden sm:inline font-mono tabular-nums text-slate-300 truncate">
                  {activeAssessment.incidentCode}
                </span>
              </div>
            </div>

            {/* Zone 2 / Concise Single-Line Nav Tabs on Desktop */}
            <nav className="hidden xl:flex items-center gap-6 text-xs font-medium text-slate-400">
              {NAV_ITEMS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-current={activeTab === item.id ? "page" : undefined}
                  onClick={() => setActiveTab(item.id)}
                  className={`whitespace-nowrap shrink-0 py-1 transition-colors border-b-2 ${
                    activeTab === item.id
                      ? "text-slate-100 border-blue-500"
                      : "border-transparent hover:text-slate-200"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </nav>

            {/* Zone 3 / Primary Actions */}
            <div className="flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setAnalysisError(null);
                  setUploadModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-[#0F1623] border border-slate-700 hover:border-slate-500 text-slate-200 transition-colors whitespace-nowrap shrink-0"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Upload Imagery</span>
              </button>
              <button
                type="button"
                onClick={handleQuickDownloadReport}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition-colors whitespace-nowrap shrink-0"
              >
                {downloadedFlash ? (
                  <Check className="w-3.5 h-3.5" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span>{downloadedFlash ? "Report Saved" : "Download Report"}</span>
              </button>
            </div>
          </div>
        </header>

        {/* Main Viewport */}
        <main id="main-content" className="flex-1 px-5 lg:px-8 py-6">
          <div className="max-w-[1320px] mx-auto space-y-6">
            {activeTab === "overview" && (
              <>
                {/* Hero Split: Aerial Recon Image + Executive Situation Brief */}
                <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
                  <div className="lg:col-span-7 relative rounded-xl overflow-hidden border border-slate-800/80 bg-[#0F1623] min-h-[300px]">
                    {activeAssessment.imageUrl ? (
                      <img
                        src={activeAssessment.imageUrl}
                        alt={activeAssessment.title}
                        referrerPolicy="no-referrer"
                        decoding="async"
                        className="w-full h-full max-h-[390px] object-cover"
                      />
                    ) : (
                      <div className="w-full h-full min-h-[300px] flex flex-col items-center justify-center bg-gradient-to-br from-slate-900 to-slate-950 text-slate-400">
                        <Layers className="w-8 h-8 mb-2 text-slate-400" />
                        <span className="text-xs">{activeAssessment.title}</span>
                      </div>
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-[#080C14] via-[#080C14]/35 to-transparent pointer-events-none" />
                    <div className="absolute bottom-0 inset-x-0 p-5 flex flex-wrap items-end justify-between gap-4">
                      <div>
                        <div className="text-xs text-slate-300 font-mono tabular-nums">
                          {activeAssessment.imageSourceLabel} ·{" "}
                          {activeAssessment.isDemo ||
                          activeAssessment.coordinateSource === "demo"
                            ? "Demo Coordinates"
                            : activeAssessment.coordinateSource === "supplied"
                            ? "Supplied GPS"
                            : "AI-Estimated"}{" "}
                          {activeAssessment.centerCoordinates.lat.toFixed(4)}°,{" "}
                          {activeAssessment.centerCoordinates.lng.toFixed(4)}°
                        </div>
                        <h1 className="text-xl sm:text-2xl font-semibold text-white mt-1">
                          {activeAssessment.title}
                        </h1>
                      </div>
                      <button
                        type="button"
                        onClick={handleRerunActiveImage}
                        disabled={isAnalyzing}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-[#0F1623]/90 hover:bg-[#151E2E] border border-slate-700 text-slate-100 transition-colors whitespace-nowrap shrink-0"
                      >
                        {isAnalyzing ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="w-3.5 h-3.5" />
                        )}
                        <span>Analyze with Live Gemini</span>
                      </button>
                    </div>
                  </div>

                  <div className="lg:col-span-5 bg-[#0F1623] border border-slate-800/80 rounded-xl p-6 flex flex-col justify-between space-y-5">
                    <div className="space-y-4">
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-xs text-slate-400">
                          {activeAssessment.isDemo ? "Demo Data Assessment" : "Live Gemini Assessment"}
                        </span>
                        <RiskBadge level={activeAssessment.overallRisk} size="md" />
                      </div>

                      <div>
                        <div className="text-xs text-slate-400">
                          {activeAssessment.disasterType}
                        </div>
                        <div className="mt-2 flex items-baseline gap-2">
                          <span className="text-3xl font-semibold font-mono tabular-nums text-slate-100">
                            {activeAssessment.overallSeverityIndex}
                          </span>
                          <span className="text-xs text-slate-400 font-mono">
                            / 100 Composite Severity Index
                          </span>
                        </div>
                      </div>

                      <p className="text-sm text-slate-300 leading-relaxed">
                        {activeAssessment.executiveSummary}
                      </p>
                    </div>

                    <div className="grid grid-cols-3 gap-3 pt-4 border-t border-slate-800/80">
                      <div>
                        <div className="text-[11px] text-slate-400">Affected Sectors</div>
                        <div className="text-base font-semibold font-mono tabular-nums text-slate-100 mt-0.5">
                          {activeAssessment.affectedLocations.length}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-400">Est. Impacted</div>
                        <div className="text-base font-semibold font-mono tabular-nums text-slate-100 mt-0.5">
                          ~{totalAffectedEstimate}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-400">Emergency Hubs</div>
                        <div className="text-base font-semibold font-mono tabular-nums text-slate-100 mt-0.5">
                          {activeAssessment.emergencyCentres.length} Ready
                        </div>
                      </div>
                    </div>
                  </div>
                </section>

                {/* Inline Disaster Image Upload Dropzone Strip */}
                <section>
                  <UploadPanel
                    isAnalyzing={isAnalyzing}
                    liveAgents={liveAgents}
                    errorMessage={analysisError}
                    onStartAnalysis={handleStartAnalysis}
                    onCancelAnalysis={handleCancelAnalysis}
                  />
                </section>

                {/* Flood, Building, and Road Damage Assessment */}
                <section className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="text-base font-semibold text-slate-100">
                      Flood, Building &amp; Road Damage Assessment
                    </h2>
                    <span className="text-xs text-slate-400">
                      High / Medium / Low Risk Classification
                    </span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                    {[
                      {
                        key: "flood",
                        title: "Flood Assessment",
                        icon: Waves,
                        domain: activeAssessment.floodDamage,
                      },
                      {
                        key: "building",
                        title: "Building Damage",
                        icon: Building2,
                        domain: activeAssessment.buildingDamage,
                      },
                      {
                        key: "road",
                        title: "Road Infrastructure",
                        icon: Route,
                        domain: activeAssessment.roadDamage,
                      },
                    ].map(({ key, title, icon: Icon, domain }) => {
                      const barColor =
                        domain.riskLevel === "High"
                          ? "bg-red-500"
                          : domain.riskLevel === "Medium"
                          ? "bg-amber-500"
                          : "bg-emerald-500";
                      return (
                        <div
                          key={key}
                          className="bg-[#0F1623] border border-slate-800/80 rounded-xl p-5 flex flex-col justify-between space-y-4"
                        >
                          <div className="space-y-3">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <Icon className="w-4 h-4 text-blue-400 shrink-0" />
                                <h3 className="text-sm font-semibold text-slate-100">
                                  {title}
                                </h3>
                              </div>
                              <RiskBadge level={domain.riskLevel} />
                            </div>

                            <div className="flex items-baseline justify-between">
                              <span className="text-xs text-slate-400">
                                {domain.statusLabel}
                              </span>
                              <span className="text-lg font-semibold font-mono tabular-nums text-slate-100">
                                {domain.severityScore}/100
                              </span>
                            </div>

                            <div
                              role="progressbar"
                              aria-label={`${title} severity score`}
                              aria-valuenow={domain.severityScore}
                              aria-valuemin={0}
                              aria-valuemax={100}
                              className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden"
                            >
                              <div
                                className={`h-full rounded-full ${barColor}`}
                                style={{ width: `${domain.severityScore}%` }}
                              />
                            </div>

                            <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-800/70">
                              {domain.metrics.map((m, i) => (
                                <div key={i}>
                                  <div className="text-[11px] text-slate-400 truncate">
                                    {m.label}
                                  </div>
                                  <div className="text-xs font-medium font-mono tabular-nums text-slate-200 mt-0.5 truncate">
                                    {m.value}
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>

                          <ul className="space-y-1.5 pt-3 border-t border-slate-800/70 text-xs text-slate-300">
                            {domain.observations.map((obs, idx) => (
                              <li key={idx} className="leading-relaxed">
                                • {obs}
                              </li>
                            ))}
                          </ul>
                        </div>
                      );
                    })}
                  </div>
                </section>

                {/* Five Coordinated AI Agents Summary Strip */}
                <section className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="text-base font-semibold text-slate-100">
                      Five Coordinated AI Agents
                    </h2>
                    <button
                      type="button"
                      onClick={() => setActiveTab("agents")}
                      className="inline-flex items-center gap-1 text-xs font-medium text-blue-400 hover:text-blue-300 transition-colors"
                    >
                      <span>Inspect Full Agent Trace</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
                    {activeAssessment.agents.map((agent) => (
                      <button
                        key={agent.id}
                        type="button"
                        onClick={() => setActiveTab("agents")}
                        className="text-left bg-[#0F1623] border border-slate-800/80 hover:border-slate-600 rounded-xl p-4 transition-colors space-y-2"
                      >
                        <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                          <span className="text-blue-400">Agent 0{agent.order}</span>
                          <span className="text-emerald-400">{agent.confidence}% conf</span>
                        </div>
                        <h3 className="text-sm font-semibold text-slate-100">
                          {agent.name}
                        </h3>
                        <p className="text-xs text-slate-400 line-clamp-3 leading-relaxed">
                          {agent.summary}
                        </p>
                      </button>
                    ))}
                  </div>
                </section>

                {/* Interactive Map Preview */}
                <section className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="text-base font-semibold text-slate-100">
                      Affected Locations &amp; Emergency Centres Map
                    </h2>
                    <button
                      type="button"
                      onClick={() => setActiveTab("map")}
                      className="inline-flex items-center gap-1 text-xs font-medium text-blue-400 hover:text-blue-300 transition-colors"
                    >
                      <span>Expand Full Tactical Map</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <Suspense
                    fallback={
                      <SectionSkeleton
                        heightClass="h-[400px]"
                        label="Loading OpenStreetMap Tactical View..."
                      />
                    }
                  >
                    <TacticalMap
                      assessment={activeAssessment}
                      compact
                      onDispatchFromMap={handleDispatchFromMap}
                    />
                  </Suspense>
                </section>

                {/* Rescue Recommendations Quick List */}
                <section className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="text-base font-semibold text-slate-100">
                      Emergency Rescue Recommendations
                    </h2>
                    <button
                      type="button"
                      onClick={() => setActiveTab("dispatch")}
                      className="inline-flex items-center gap-1 text-xs font-medium text-blue-400 hover:text-blue-300 transition-colors"
                    >
                      <span>Open Dispatch Console</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="bg-[#0F1623] border border-slate-800/80 rounded-xl divide-y divide-slate-800/80">
                    {activeAssessment.rescueRecommendations.map((rec) => (
                      <div
                        key={rec.id}
                        className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                      >
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <RiskBadge level={rec.priority} suffix="Priority" />
                            <span className="text-sm font-semibold text-slate-100">
                              {rec.title}
                            </span>
                          </div>
                          <div className="text-xs text-slate-400">
                            {rec.targetLocationName} · {rec.assignedUnit} ·{" "}
                            <span className="font-mono tabular-nums">
                              ETA {rec.etaMinutes}m
                            </span>{" "}
                            · {rec.dispatchStatus}
                          </div>
                        </div>

                        <div className="shrink-0">
                          {rec.dispatchStatus === "Recommended" ? (
                            <button
                              type="button"
                              onClick={() =>
                                handleUpdateDispatchStatus(rec.id, "Dispatched")
                              }
                              className="px-3.5 py-1.5 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition-colors whitespace-nowrap"
                            >
                              Dispatch Unit
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setActiveTab("dispatch")}
                              className="px-3.5 py-1.5 text-xs font-medium rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 transition-colors whitespace-nowrap"
                            >
                              Manage ({rec.dispatchStatus})
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              </>
            )}

            {activeTab === "agents" && (
              <Suspense
                fallback={<SectionSkeleton label="Loading 5-Agent Pipeline..." />}
              >
                <AgentPipelineView
                  agents={activeAssessment.agents}
                  isAnalyzing={isAnalyzing}
                  onRerunActiveImage={handleRerunActiveImage}
                  incidentTitle={activeAssessment.title}
                  isDemo={activeAssessment.isDemo}
                />
              </Suspense>
            )}

            {activeTab === "map" && (
              <Suspense
                fallback={
                  <SectionSkeleton
                    heightClass="h-[520px]"
                    label="Loading OpenStreetMap Tactical View..."
                  />
                }
              >
                <TacticalMap
                  assessment={activeAssessment}
                  onDispatchFromMap={handleDispatchFromMap}
                />
              </Suspense>
            )}

            {activeTab === "dispatch" && (
              <Suspense
                fallback={<SectionSkeleton label="Loading Rescue Dispatch Console..." />}
              >
                <RescueDispatchView
                  recommendations={activeAssessment.rescueRecommendations}
                  onUpdateStatus={handleUpdateDispatchStatus}
                  incidentTitle={activeAssessment.title}
                />
              </Suspense>
            )}

            {activeTab === "report" && (
              <Suspense
                fallback={<SectionSkeleton label="Loading Assessment Report..." />}
              >
                <ReportView assessment={activeAssessment} />
              </Suspense>
            )}
          </div>
        </main>
      </div>

      {/* Upload Modal */}
      {uploadModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Upload Disaster Imagery"
        >
          <UploadPanel
            isModal
            isAnalyzing={isAnalyzing}
            liveAgents={liveAgents}
            errorMessage={analysisError}
            onStartAnalysis={handleStartAnalysis}
            onCancelAnalysis={handleCancelAnalysis}
            onClose={() => {
              if (!isAnalyzing) setUploadModalOpen(false);
            }}
          />
        </div>
      )}
    </div>
  );
}
