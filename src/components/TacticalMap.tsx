import { memo, useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import {
  Circle,
  MapContainer,
  Marker,
  Polyline,
  Popup,
  ScaleControl,
  TileLayer,
  useMap,
} from "react-leaflet";
import {
  Building2,
  Compass,
  Crosshair,
  Flame,
  Home,
  Layers,
  LocateFixed,
  MapPin,
  Minus,
  Navigation,
  Plane,
  Plus,
} from "lucide-react";
import type {
  AffectedLocation,
  DisasterAssessment,
  EmergencyCentre,
  RescueRecommendation,
  RiskLevel,
} from "../types/disaster";
import { RiskBadge } from "./RiskBadge";

interface TacticalMapProps {
  assessment: DisasterAssessment;
  compact?: boolean;
  onDispatchFromMap?: (recommendationId: string) => void;
}

type MapFilter = "all" | "High" | "Medium" | "Low" | "centres";

type SelectedEntity =
  | { kind: "location"; item: AffectedLocation }
  | { kind: "centre"; item: EmergencyCentre }
  | null;

const RISK_HEX: Record<RiskLevel, string> = {
  High: "#EF4444", // Red
  Medium: "#F97316", // Orange
  Low: "#22C55E", // Green
};

const CENTRE_BLUE = "#3B82F6";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function createLocationDivIcon(loc: AffectedLocation, isSelected: boolean): L.DivIcon {
  const color = RISK_HEX[loc.riskLevel];
  const letter = loc.riskLevel[0];
  const ring = isSelected
    ? "box-shadow: 0 0 0 3px rgba(255,255,255,0.9), 0 4px 12px rgba(0,0,0,0.6);"
    : "box-shadow: 0 2px 8px rgba(0,0,0,0.65);";
  const shapeRadius =
    loc.riskLevel === "High" ? "4px" : loc.riskLevel === "Medium" ? "6px" : "9999px";
  const transform = loc.riskLevel === "High" ? "transform: rotate(45deg);" : "";
  const innerTransform = loc.riskLevel === "High" ? "transform: rotate(-45deg);" : "";

  return L.divIcon({
    className: "disasterai-marker-icon",
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    popupAnchor: [0, -14],
    html: `<div title="${escapeHtml(loc.name)}" style="width:28px;height:28px;display:flex;align-items:center;justify-content:center;background:${color};border:2px solid #0B101B;border-radius:${shapeRadius};${transform}${ring}color:#ffffff;font-family:'JetBrains Mono',monospace;font-size:11px;font-weight:700;"><span style="${innerTransform}">${letter}</span></div>`,
  });
}

function createCentreDivIcon(centre: EmergencyCentre, isSelected: boolean): L.DivIcon {
  const code =
    centre.type === "Hospital"
      ? "H"
      : centre.type === "Fire & Rescue"
      ? "F"
      : centre.type === "Relief Shelter"
      ? "S"
      : "L";
  const ring = isSelected
    ? "box-shadow: 0 0 0 3px rgba(255,255,255,0.9), 0 4px 12px rgba(0,0,0,0.6);"
    : "box-shadow: 0 2px 8px rgba(0,0,0,0.65);";

  return L.divIcon({
    className: "disasterai-centre-icon",
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    popupAnchor: [0, -14],
    html: `<div title="${escapeHtml(centre.name)}" style="width:28px;height:28px;display:flex;align-items:center;justify-content:center;background:${CENTRE_BLUE};border:2px solid #0B101B;border-radius:6px;${ring}color:#ffffff;font-family:'JetBrains Mono',monospace;font-size:11px;font-weight:700;">${code}</div>`,
  });
}

function computeAssessmentBounds(assessment: DisasterAssessment): L.LatLngBoundsExpression {
  const pts: [number, number][] = [
    [assessment.centerCoordinates.lat, assessment.centerCoordinates.lng],
    ...assessment.affectedLocations.map((l) => [l.lat, l.lng] as [number, number]),
    ...assessment.emergencyCentres.map((c) => [c.lat, c.lng] as [number, number]),
  ];
  return pts;
}

function MapController({
  assessment,
  selected,
  onMapReady,
  containerEl,
}: {
  assessment: DisasterAssessment;
  selected: SelectedEntity;
  onMapReady: (map: L.Map) => void;
  containerEl: HTMLDivElement | null;
}) {
  const map = useMap();
  const latestAssessmentRef = useRef(assessment);
  latestAssessmentRef.current = assessment;

  useEffect(() => {
    onMapReady(map);
  }, [map, onMapReady]);

  useEffect(() => {
    const timer = setTimeout(() => {
      map.invalidateSize();
      const bounds = computeAssessmentBounds(latestAssessmentRef.current);
      map.fitBounds(bounds, { padding: [44, 44], maxZoom: 15, animate: true });
    }, 60);
    return () => clearTimeout(timer);
  }, [map, assessment.id, assessment.analyzedAt]);

  useEffect(() => {
    if (!containerEl || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      map.invalidateSize();
    });
    ro.observe(containerEl);
    return () => ro.disconnect();
  }, [map, containerEl]);

  useEffect(() => {
    if (!selected) return;
    map.panTo([selected.item.lat, selected.item.lng], { animate: true });
  }, [map, selected]);

  return null;
}

export const TacticalMap = memo(function TacticalMap({
  assessment,
  compact = false,
  onDispatchFromMap,
}: TacticalMapProps) {
  const [filter, setFilter] = useState<MapFilter>("all");
  const [showAffectedAreas, setShowAffectedAreas] = useState(true);
  const [showCentres, setShowCentres] = useState(true);
  const [showRoutes, setShowRoutes] = useState(true);
  const [darkMapMode, setDarkMapMode] = useState(true);

  const mapRef = useRef<L.Map | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [selected, setSelected] = useState<SelectedEntity>(() =>
    assessment.affectedLocations[0]
      ? { kind: "location", item: assessment.affectedLocations[0] }
      : null
  );

  useEffect(() => {
    setSelected(
      assessment.affectedLocations[0]
        ? { kind: "location", item: assessment.affectedLocations[0] }
        : null
    );
  }, [assessment.id, assessment.analyzedAt, assessment.affectedLocations]);

  const visibleLocations = useMemo(() => {
    if (filter === "centres") return [];
    if (filter === "all") return assessment.affectedLocations;
    return assessment.affectedLocations.filter((l) => l.riskLevel === filter);
  }, [assessment.affectedLocations, filter]);

  const visibleCentres = useMemo(() => {
    if (!showCentres && filter !== "centres") return [];
    return assessment.emergencyCentres;
  }, [assessment.emergencyCentres, showCentres, filter]);

  const centreIconMap = useMemo(() => {
    const map = new Map<string, L.DivIcon>();
    for (const c of visibleCentres) {
      const isSelected = selected?.kind === "centre" && selected.item.id === c.id;
      map.set(c.id, createCentreDivIcon(c, isSelected));
    }
    return map;
  }, [visibleCentres, selected]);

  const locationIconMap = useMemo(() => {
    const map = new Map<string, L.DivIcon>();
    for (const loc of visibleLocations) {
      const isSelected = selected?.kind === "location" && selected.item.id === loc.id;
      map.set(loc.id, createLocationDivIcon(loc, isSelected));
    }
    return map;
  }, [visibleLocations, selected]);

  const linkedRecommendations: RescueRecommendation[] = useMemo(() => {
    if (!selected) return [];
    if (selected.kind === "location") {
      return assessment.rescueRecommendations.filter(
        (r) => r.targetLocationId === selected.item.id
      );
    }
    return assessment.rescueRecommendations.filter(
      (r) => r.assignedCentreId === selected.item.id
    );
  }, [selected, assessment.rescueRecommendations]);

  const coordSourceLabel = useMemo(() => {
    if (assessment.isDemo || assessment.coordinateSource === "demo") {
      return "Demo Coordinates";
    }
    if (assessment.coordinateSource === "supplied") {
      return "Supplied GPS Coordinates";
    }
    return "AI-Estimated Coordinates";
  }, [assessment.isDemo, assessment.coordinateSource]);

  const handleZoomIn = () => {
    mapRef.current?.zoomIn();
  };

  const handleZoomOut = () => {
    mapRef.current?.zoomOut();
  };

  const handleFitBounds = () => {
    if (!mapRef.current) return;
    mapRef.current.fitBounds(computeAssessmentBounds(assessment), {
      padding: [44, 44],
      maxZoom: 15,
      animate: true,
    });
  };

  const getCentreIcon = (type: EmergencyCentre["type"]) => {
    switch (type) {
      case "Hospital":
        return Building2;
      case "Fire & Rescue":
        return Flame;
      case "Relief Shelter":
        return Home;
      case "Helipad Staging":
        return Plane;
    }
  };

  return (
    <div className="bg-[#0F1623] border border-slate-800/80 rounded-xl overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5 border-b border-slate-800/80">
        <div className="flex items-center gap-3">
          <Compass className="w-4 h-4 text-blue-400 shrink-0" />
          <div>
            <h3 className="text-sm font-semibold text-slate-100">
              OpenStreetMap Tactical Operations View
            </h3>
            <p className="text-xs text-slate-400 font-mono tabular-nums">
              {assessment.regionName} · {coordSourceLabel} ·{" "}
              {assessment.centerCoordinates.lat.toFixed(4)}°,{" "}
              {assessment.centerCoordinates.lng.toFixed(4)}°
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: "all", label: "All Markers" },
              { id: "High", label: "High Risk" },
              { id: "Medium", label: "Medium Risk" },
              { id: "Low", label: "Low Risk" },
              { id: "centres", label: "Centres Only" },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              aria-pressed={filter === tab.id}
              onClick={() => setFilter(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                filter === tab.id
                  ? "bg-blue-600 text-white"
                  : "bg-[#080C14] text-slate-400 hover:text-slate-100 border border-slate-800"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12">
        {/* Interactive OpenStreetMap Canvas */}
        <div
          ref={containerRef}
          className={`lg:col-span-8 relative bg-[#070B12] ${
            darkMapMode ? "osm-dark-tiles" : ""
          } ${compact ? "h-[400px]" : "h-[480px] lg:h-[560px]"}`}
        >
          <MapContainer
            center={[
              assessment.centerCoordinates.lat,
              assessment.centerCoordinates.lng,
            ]}
            zoom={14}
            zoomControl={false}
            scrollWheelZoom={true}
            className="w-full h-full"
          >
            <TileLayer
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
              url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            />
            <ScaleControl position="bottomleft" imperial={false} />
            <MapController
              assessment={assessment}
              selected={selected}
              onMapReady={(m) => {
                mapRef.current = m;
              }}
              containerEl={containerRef.current}
            />

            {/* Affected Area Hazard Circles */}
            {showAffectedAreas &&
              visibleLocations.map((loc) => {
                const color = RISK_HEX[loc.riskLevel];
                const radiusMeters =
                  loc.riskLevel === "High"
                    ? 240
                    : loc.riskLevel === "Medium"
                    ? 180
                    : 130;
                return (
                  <Circle
                    key={`area-${loc.id}`}
                    center={[loc.lat, loc.lng]}
                    radius={radiusMeters}
                    pathOptions={{
                      color,
                      fillColor: color,
                      fillOpacity: 0.18,
                      weight: 1.5,
                      dashArray: "5 4",
                    }}
                  />
                );
              })}

            {/* Dispatch Corridors connecting Emergency Centres to Affected Locations */}
            {showRoutes &&
              assessment.affectedLocations.map((loc) => {
                const centre = assessment.emergencyCentres.find(
                  (c) => c.id === loc.assignedCentreId
                );
                if (!centre) return null;
                const isHighlighted =
                  (selected?.kind === "location" && selected.item.id === loc.id) ||
                  (selected?.kind === "centre" && selected.item.id === centre.id);
                return (
                  <Polyline
                    key={`route-${loc.id}-${centre.id}`}
                    positions={[
                      [centre.lat, centre.lng],
                      [loc.lat, loc.lng],
                    ]}
                    pathOptions={{
                      color: isHighlighted ? "#60A5FA" : "#38BDF8",
                      opacity: isHighlighted ? 0.95 : 0.45,
                      weight: isHighlighted ? 3 : 1.75,
                      dashArray: "6 5",
                    }}
                  />
                );
              })}

            {/* Blue Emergency Centre Markers */}
            {visibleCentres.map((centre) => {
              return (
                <Marker
                  key={centre.id}
                  position={[centre.lat, centre.lng]}
                  icon={centreIconMap.get(centre.id)}
                  eventHandlers={{
                    click: () => setSelected({ kind: "centre", item: centre }),
                  }}
                >
                  <Popup>
                    <div className="min-w-[210px] space-y-1.5 text-xs">
                      <div className="font-mono text-[11px] text-blue-400">
                        Emergency Facility · {centre.type}
                      </div>
                      <div className="text-sm font-semibold text-slate-100">
                        {centre.name}
                      </div>
                      <div className="text-slate-300">
                        Status: <span className="font-medium">{centre.status}</span> ·{" "}
                        {centre.availableUnits} Units Ready
                      </div>
                      <div className="text-slate-400">
                        {centre.capabilities.join(" · ")}
                      </div>
                      <div className="font-mono tabular-nums text-[11px] text-slate-400 pt-1 border-t border-slate-800">
                        {centre.lat.toFixed(4)}°, {centre.lng.toFixed(4)}° ({coordSourceLabel})
                      </div>
                    </div>
                  </Popup>
                </Marker>
              );
            })}

            {/* Red / Orange / Green Affected Location Markers */}
            {visibleLocations.map((loc) => {
              const textColor =
                loc.riskLevel === "High"
                  ? "text-red-400"
                  : loc.riskLevel === "Medium"
                  ? "text-orange-400"
                  : "text-emerald-400";

              return (
                <Marker
                  key={loc.id}
                  position={[loc.lat, loc.lng]}
                  icon={locationIconMap.get(loc.id)}
                  eventHandlers={{
                    click: () => setSelected({ kind: "location", item: loc }),
                  }}
                >
                  <Popup>
                    <div className="min-w-[220px] space-y-1.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[11px] text-slate-400">
                          {loc.sectorCode} · {loc.hazardType}
                        </span>
                        <span className={`font-semibold ${textColor}`}>
                          {loc.riskLevel} Risk
                        </span>
                      </div>
                      <div className="text-sm font-semibold text-slate-100">
                        {loc.name}
                      </div>
                      <p className="text-slate-300 leading-snug">{loc.description}</p>
                      <div className="text-slate-400">
                        Access: <span className="text-slate-200">{loc.accessStatus}</span> ·
                        Est. Affected:{" "}
                        <span className="text-slate-200 font-mono tabular-nums">
                          ~{loc.estimatedAffected}
                        </span>
                      </div>
                      <div className="font-mono tabular-nums text-[11px] text-slate-400 pt-1 border-t border-slate-800">
                        {loc.lat.toFixed(4)}°, {loc.lng.toFixed(4)}° ({coordSourceLabel})
                      </div>
                    </div>
                  </Popup>
                </Marker>
              );
            })}
          </MapContainer>

          {/* Top Left Layer & Tile Theme Controls */}
          <div className="absolute top-3 left-3 z-[400] flex flex-wrap items-center gap-1.5 bg-[#0F1623]/92 backdrop-blur-sm border border-slate-800 rounded-lg p-1.5 text-[11px]">
            <span className="inline-flex items-center gap-1 px-2 text-slate-400">
              <Layers className="w-3 h-3" />
              <span>Layers</span>
            </span>
            <button
              type="button"
              aria-pressed={showAffectedAreas}
              onClick={() => setShowAffectedAreas((v) => !v)}
              className={`px-2 py-1 rounded transition-colors ${
                showAffectedAreas
                  ? "bg-slate-800 text-slate-100"
                  : "text-slate-500 hover:text-slate-300"
              }`}
            >
              Affected Areas
            </button>
            <button
              type="button"
              aria-pressed={showCentres}
              onClick={() => setShowCentres((v) => !v)}
              className={`px-2 py-1 rounded transition-colors ${
                showCentres
                  ? "bg-slate-800 text-slate-100"
                  : "text-slate-500 hover:text-slate-300"
              }`}
            >
              Emergency Centres
            </button>
            <button
              type="button"
              aria-pressed={showRoutes}
              onClick={() => setShowRoutes((v) => !v)}
              className={`px-2 py-1 rounded transition-colors ${
                showRoutes
                  ? "bg-slate-800 text-slate-100"
                  : "text-slate-500 hover:text-slate-300"
              }`}
            >
              Dispatch Routes
            </button>
            <button
              type="button"
              aria-pressed={darkMapMode}
              onClick={() => setDarkMapMode((v) => !v)}
              className={`px-2 py-1 rounded transition-colors ${
                darkMapMode
                  ? "bg-blue-600/25 text-blue-300 border border-blue-500/35"
                  : "bg-slate-800 text-slate-200"
              }`}
            >
              {darkMapMode ? "Dark OSM" : "Standard OSM"}
            </button>
          </div>

          {/* Top Right Zoom & Navigation Controls */}
          <div className="absolute top-3 right-3 z-[400] flex flex-col gap-1 bg-[#0F1623]/92 backdrop-blur-sm border border-slate-800 rounded-lg p-1">
            <button
              type="button"
              onClick={handleZoomIn}
              className="p-2 rounded text-slate-200 hover:bg-slate-800 transition-colors"
              aria-label="Zoom in map"
              title="Zoom in"
            >
              <Plus className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleZoomOut}
              className="p-2 rounded text-slate-200 hover:bg-slate-800 transition-colors"
              aria-label="Zoom out map"
              title="Zoom out"
            >
              <Minus className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleFitBounds}
              className="p-2 rounded text-slate-200 hover:bg-slate-800 transition-colors border-t border-slate-800"
              aria-label="Fit all markers in view"
              title="Fit all markers"
            >
              <LocateFixed className="w-4 h-4" />
            </button>
          </div>

          {/* Legend Overlay (Bottom Left above Scale) */}
          <div className="absolute bottom-8 left-3 z-[400] hidden sm:flex items-center gap-3 bg-[#0F1623]/92 backdrop-blur-sm border border-slate-800 rounded-lg px-3 py-1.5 text-[11px] text-slate-200">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rotate-45 bg-[#EF4444] border border-slate-950 inline-block" />
              High Risk
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#F97316] border border-slate-950 inline-block" />
              Medium Risk
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-[#22C55E] border border-slate-950 inline-block" />
              Low Risk
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#3B82F6] border border-slate-950 inline-block" />
              Emergency Centre
            </span>
          </div>
        </div>

        {/* Tactical Inspector Sidebar */}
        <div className="lg:col-span-4 border-t lg:border-t-0 lg:border-l border-slate-800/80 p-5 flex flex-col justify-between bg-[#0C121D]">
          {selected ? (
            <div className="space-y-4">
              {selected.kind === "location" ? (
                <>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-xs font-mono tabular-nums text-slate-400">
                        Affected Sector · {selected.item.sectorCode}
                      </div>
                      <h4 className="text-base font-semibold text-slate-100 mt-1">
                        {selected.item.name}
                      </h4>
                    </div>
                    <RiskBadge level={selected.item.riskLevel} />
                  </div>

                  <p className="text-xs text-slate-300 leading-relaxed">
                    {selected.item.description}
                  </p>

                  <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-800/80 text-xs">
                    <div>
                      <div className="text-slate-400">Hazard Type</div>
                      <div className="text-slate-200 font-medium mt-0.5">
                        {selected.item.hazardType}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">Road Access</div>
                      <div className="text-slate-200 font-medium mt-0.5">
                        {selected.item.accessStatus}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">Est. Affected</div>
                      <div className="text-slate-200 font-mono tabular-nums font-medium mt-0.5">
                        ~{selected.item.estimatedAffected} Persons
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">{coordSourceLabel}</div>
                      <div className="text-slate-200 font-mono tabular-nums mt-0.5">
                        {selected.item.lat.toFixed(4)}, {selected.item.lng.toFixed(4)}
                      </div>
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-xs font-mono text-blue-400">
                        Emergency Centre · {selected.item.type}
                      </div>
                      <h4 className="text-base font-semibold text-slate-100 mt-1">
                        {selected.item.name}
                      </h4>
                    </div>
                    <span className="px-2 py-0.5 text-[11px] font-medium rounded border border-blue-500/35 bg-blue-500/10 text-blue-300 whitespace-nowrap">
                      {selected.item.status}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-800/80 text-xs">
                    <div>
                      <div className="text-slate-400">Available Units</div>
                      <div className="text-slate-200 font-mono tabular-nums font-medium mt-0.5">
                        {selected.item.availableUnits} Ready
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">Distance to Core</div>
                      <div className="text-slate-200 font-mono tabular-nums font-medium mt-0.5">
                        {selected.item.distanceKm}
                      </div>
                    </div>
                    <div className="col-span-2">
                      <div className="text-slate-400">{coordSourceLabel}</div>
                      <div className="text-slate-200 font-mono tabular-nums mt-0.5">
                        {selected.item.lat.toFixed(4)}, {selected.item.lng.toFixed(4)}
                      </div>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-slate-800/80">
                    <div className="text-xs text-slate-400 mb-2">Capabilities</div>
                    <ul className="space-y-1 text-xs text-slate-300">
                      {selected.item.capabilities.map((cap, idx) => (
                        <li key={idx} className="flex items-center gap-2">
                          <Crosshair className="w-3 h-3 text-blue-400 shrink-0" />
                          <span>{cap}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </>
              )}

              {/* Linked Dispatch Actions */}
              {linkedRecommendations.length > 0 && (
                <div className="pt-3 border-t border-slate-800/80 space-y-2.5">
                  <div className="text-xs font-medium text-slate-400">
                    Assigned Rescue Directives
                  </div>
                  {linkedRecommendations.map((rec) => (
                    <div
                      key={rec.id}
                      className="p-3 rounded-lg bg-[#080C14] border border-slate-800 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-xs font-medium text-slate-100">
                          {rec.title}
                        </span>
                        <span className="text-[11px] font-mono tabular-nums text-blue-400 shrink-0">
                          ETA {rec.etaMinutes}m
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {rec.assignedUnit} · {rec.dispatchStatus}
                      </div>
                      {onDispatchFromMap && rec.dispatchStatus === "Recommended" && (
                        <button
                          type="button"
                          onClick={() => onDispatchFromMap(rec.id)}
                          className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded bg-blue-600 hover:bg-blue-500 text-white transition-colors"
                        >
                          <Navigation className="w-3 h-3" />
                          <span>Dispatch Assigned Unit</span>
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center text-center py-12 text-slate-400">
              <MapPin className="w-6 h-6 text-slate-400 mb-2" />
              <p className="text-sm font-medium text-slate-300">
                Select a Location or Centre
              </p>
              <p className="text-xs text-slate-400 mt-1">
                Click any marker on the OpenStreetMap to inspect risk classification and dispatch routes.
              </p>
            </div>
          )}

          {/* Quick Marker Jump Lists */}
          <div className="pt-4 mt-4 border-t border-slate-800/80 space-y-3">
            <div>
              <div className="text-[11px] text-slate-400 mb-1.5">
                Affected Locations ({assessment.affectedLocations.length})
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {assessment.affectedLocations.map((loc) => (
                  <button
                    key={loc.id}
                    type="button"
                    onClick={() => setSelected({ kind: "location", item: loc })}
                    className={`text-left px-2.5 py-1.5 rounded border text-[11px] truncate transition-colors flex items-center gap-1.5 ${
                      selected?.kind === "location" && selected.item.id === loc.id
                        ? "bg-slate-800 border-slate-500 text-slate-100"
                        : "bg-[#080C14] border-slate-800 text-slate-300 hover:border-slate-700"
                    }`}
                  >
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: RISK_HEX[loc.riskLevel] }}
                    />
                    <span className="truncate">{loc.name}</span>
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="text-[11px] text-slate-400 mb-1.5">
                Emergency Centres ({assessment.emergencyCentres.length})
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {assessment.emergencyCentres.map((ctr) => {
                  const Icon = getCentreIcon(ctr.type);
                  return (
                    <button
                      key={ctr.id}
                      type="button"
                      onClick={() => setSelected({ kind: "centre", item: ctr })}
                      className={`text-left px-2.5 py-1.5 rounded border text-[11px] truncate transition-colors flex items-center gap-1.5 ${
                        selected?.kind === "centre" && selected.item.id === ctr.id
                          ? "bg-blue-600/20 border-blue-500/50 text-blue-200"
                          : "bg-[#080C14] border-slate-800 text-slate-300 hover:border-slate-700"
                      }`}
                    >
                      <Icon className="w-3 h-3 text-blue-400 shrink-0" />
                      <span className="truncate">{ctr.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
});
