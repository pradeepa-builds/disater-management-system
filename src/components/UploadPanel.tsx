import React, { memo, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  ImagePlus,
  Loader2,
  Play,
  Square,
  Upload,
  X,
} from "lucide-react";
import type { AgentExecution } from "../types/disaster";
import {
  prepareDisasterImage,
  validateCoordinateInputs,
  type PreparedImagePayload,
} from "../utils/imageOptimizer";

interface UploadPanelProps {
  isAnalyzing: boolean;
  liveAgents: AgentExecution[];
  errorMessage: string | null;
  onStartAnalysis: (payload: {
    imageBase64: string;
    mimeType: "image/jpeg" | "image/png";
    fileName: string;
    sectorHint: string;
    previewDataUrl: string;
    suppliedCoordinates?: { lat: number; lng: number };
  }) => void;
  onCancelAnalysis?: () => void;
  onClose?: () => void;
  isModal?: boolean;
}

export const UploadPanel = memo(function UploadPanel({
  isAnalyzing,
  liveAgents,
  errorMessage,
  onStartAnalysis,
  onCancelAnalysis,
  onClose,
  isModal = false,
}: UploadPanelProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isPreparing, setIsPreparing] = useState(false);
  const [fileInfo, setFileInfo] = useState<PreparedImagePayload | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [sectorHint, setSectorHint] = useState("");
  const [latInput, setLatInput] = useState("");
  const [lngInput, setLngInput] = useState("");

  const handleFile = async (file: File) => {
    setValidationError(null);
    setIsPreparing(true);
    try {
      const prepared = await prepareDisasterImage(file);
      setFileInfo(prepared);
    } catch (err) {
      setValidationError(
        err instanceof Error
          ? err.message
          : "Could not process selected image file."
      );
    } finally {
      setIsPreparing(false);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void handleFile(file);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!fileInfo || isAnalyzing || isPreparing) return;

    setValidationError(null);
    const coordCheck = validateCoordinateInputs(latInput, lngInput);
    if (coordCheck.error) {
      setValidationError(coordCheck.error);
      return;
    }

    onStartAnalysis({
      imageBase64: fileInfo.imageBase64,
      mimeType: fileInfo.mimeType,
      fileName: fileInfo.fileName,
      sectorHint: sectorHint.trim(),
      previewDataUrl: fileInfo.previewDataUrl,
      suppliedCoordinates: coordCheck.coordinates,
    });
  };

  const activeError = validationError || errorMessage;
  const completedCount = liveAgents.filter((a) => a.status === "completed").length;

  return (
    <div
      className={
        isModal
          ? "bg-[#0F1623] border border-slate-800 rounded-xl w-full max-w-3xl overflow-hidden shadow-2xl"
          : "bg-[#0F1623] border border-slate-800/80 rounded-xl overflow-hidden"
      }
    >
      <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800/80">
        <div>
          <h2 className="text-base font-semibold text-slate-100">
            Disaster Imagery Upload &amp; Multi-Agent Assessment
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Upload aerial, drone, or street-level JPG/PNG imagery for 5-agent Gemini analysis
          </p>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            disabled={isAnalyzing}
            className="p-2 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800/70 transition-colors disabled:opacity-40"
            aria-label="Close upload dialog"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      <form onSubmit={handleSubmit} className="p-6 space-y-5" noValidate>
        {!fileInfo ? (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            className={`border border-dashed rounded-xl p-8 text-center transition-colors ${
              isDragging
                ? "border-blue-400 bg-blue-500/10"
                : "border-slate-700 bg-[#0B101B] hover:border-slate-500"
            }`}
          >
            <input
              ref={inputRef}
              type="file"
              aria-label="Select JPG or PNG disaster imagery file"
              accept="image/jpeg,image/png,.jpg,.jpeg,.png"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleFile(file);
                e.target.value = "";
              }}
            />
            <div className="mx-auto w-11 h-11 rounded-lg bg-slate-800/80 border border-slate-700 flex items-center justify-center mb-3">
              {isPreparing ? (
                <Loader2 className="w-5 h-5 text-blue-400 animate-spin" />
              ) : (
                <ImagePlus className="w-5 h-5 text-blue-400" />
              )}
            </div>
            <p className="text-sm font-medium text-slate-200">
              {isPreparing
                ? "Optimizing disaster imagery for fast assessment..."
                : "Drop disaster reconnaissance photo here"}
            </p>
            <p className="text-xs text-slate-400 mt-1">
              Supports JPG and PNG up to 18 MB · Auto-optimized &amp; processed via server-side Gemini Vision
            </p>
            <button
              type="button"
              disabled={isPreparing}
              onClick={() => inputRef.current?.click()}
              className="mt-4 inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white transition-colors whitespace-nowrap shrink-0"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Select JPG or PNG File</span>
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-stretch">
            <div className="md:col-span-6 relative rounded-lg overflow-hidden border border-slate-800 bg-[#080C14] min-h-[200px]">
              <img
                src={fileInfo.previewDataUrl}
                alt="Selected disaster reconnaissance preview"
                referrerPolicy="no-referrer"
                decoding="async"
                className="w-full h-full max-h-[240px] object-cover"
              />
              {!isAnalyzing && (
                <button
                  type="button"
                  onClick={() => {
                    setFileInfo(null);
                    setValidationError(null);
                  }}
                  className="absolute top-2.5 right-2.5 px-2.5 py-1 text-xs font-medium rounded bg-slate-950/90 text-slate-200 border border-slate-700 hover:bg-slate-900 transition-colors"
                >
                  Change Image
                </button>
              )}
            </div>

            <div className="md:col-span-6 flex flex-col justify-between space-y-4">
              <div className="space-y-3">
                <div>
                  <div className="text-xs text-slate-400">Selected File</div>
                  <div className="text-sm font-medium text-slate-100 truncate mt-0.5">
                    {fileInfo.fileName}
                  </div>
                  <div className="text-xs text-slate-400 font-mono tabular-nums mt-1">
                    {fileInfo.dimensions} · {fileInfo.fileSizeLabel} ·{" "}
                    {fileInfo.mimeType === "image/png" ? "PNG" : "JPG"}
                    {fileInfo.optimizationNote ? ` (${fileInfo.optimizationNote})` : ""}
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="sector-hint-input"
                    className="block text-xs font-medium text-slate-300 mb-1.5"
                  >
                    Location or Context Note (Optional)
                  </label>
                  <input
                    id="sector-hint-input"
                    type="text"
                    maxLength={240}
                    value={sectorHint}
                    onChange={(e) => setSectorHint(e.target.value)}
                    disabled={isAnalyzing}
                    placeholder="e.g., Harbor District South, post-storm drone sweep"
                    className="w-full px-3 py-2 text-sm rounded-lg bg-[#080C14] border border-slate-800 text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-blue-500 disabled:opacity-60"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="supplied-lat-input"
                      className="block text-xs font-medium text-slate-300 mb-1"
                    >
                      Latitude (Optional)
                    </label>
                    <input
                      id="supplied-lat-input"
                      type="text"
                      inputMode="decimal"
                      aria-invalid={Boolean(validationError && latInput.trim())}
                      value={latInput}
                      onChange={(e) => setLatInput(e.target.value)}
                      disabled={isAnalyzing}
                      placeholder="e.g., 29.3013"
                      className="w-full px-3 py-1.5 text-xs font-mono tabular-nums rounded-lg bg-[#080C14] border border-slate-800 text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-blue-500 disabled:opacity-60"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="supplied-lng-input"
                      className="block text-xs font-medium text-slate-300 mb-1"
                    >
                      Longitude (Optional)
                    </label>
                    <input
                      id="supplied-lng-input"
                      type="text"
                      inputMode="decimal"
                      aria-invalid={Boolean(validationError && lngInput.trim())}
                      value={lngInput}
                      onChange={(e) => setLngInput(e.target.value)}
                      disabled={isAnalyzing}
                      placeholder="e.g., -94.7977"
                      className="w-full px-3 py-1.5 text-xs font-mono tabular-nums rounded-lg bg-[#080C14] border border-slate-800 text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-blue-500 disabled:opacity-60"
                    />
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2.5 pt-2">
                <button
                  type="submit"
                  disabled={isAnalyzing || isPreparing}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg bg-blue-600 hover:bg-blue-500 disabled:bg-blue-600/50 text-white transition-colors whitespace-nowrap shrink-0"
                >
                  {isAnalyzing ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Coordinating 5 AI Agents...</span>
                    </>
                  ) : (
                    <>
                      <Play className="w-4 h-4" />
                      <span>Run 5-Agent Assessment</span>
                    </>
                  )}
                </button>
                {isAnalyzing && onCancelAnalysis && (
                  <button
                    type="button"
                    onClick={onCancelAnalysis}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-medium rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-colors whitespace-nowrap shrink-0"
                    aria-label="Cancel active analysis"
                  >
                    <Square className="w-3.5 h-3.5" />
                    <span>Cancel</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {(isAnalyzing || liveAgents.some((a) => a.status !== "idle")) && (
          <div
            className="border-t border-slate-800/80 pt-4 space-y-2.5"
            aria-live="polite"
          >
            <div className="flex items-center justify-between text-xs text-slate-300">
              <span className="font-medium">Multi-Agent Execution Pipeline</span>
              <span className="font-mono tabular-nums text-slate-400">
                {completedCount} / 5 Completed
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
              {liveAgents.map((agent) => {
                const stateStyles =
                  agent.status === "completed"
                    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                    : agent.status === "running"
                    ? "border-blue-500/50 bg-blue-500/10 text-blue-300"
                    : agent.status === "error"
                    ? "border-red-500/40 bg-red-500/10 text-red-300"
                    : "border-slate-800 bg-[#080C14] text-slate-400";
                return (
                  <div
                    key={agent.id}
                    className={`rounded-lg border px-3 py-2.5 transition-colors ${stateStyles}`}
                  >
                    <div className="flex items-center justify-between gap-1 text-[11px] font-mono tabular-nums">
                      <span>0{agent.order}</span>
                      {agent.status === "running" && (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-400" />
                      )}
                      {agent.status === "completed" && (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      )}
                    </div>
                    <div className="text-xs font-medium text-slate-100 mt-1 leading-snug">
                      {agent.name.replace(" Agent", "")}
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5 truncate">
                      {agent.status === "completed" && agent.durationMs
                        ? `${(agent.durationMs / 1000).toFixed(1)}s`
                        : agent.status === "running"
                        ? "Analyzing..."
                        : agent.status === "error"
                        ? "Failed"
                        : "Queued"}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {activeError && (
          <div
            role="alert"
            className="flex items-start gap-2.5 p-3.5 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300"
          >
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            <span>{activeError}</span>
          </div>
        )}
      </form>
    </div>
  );
});
