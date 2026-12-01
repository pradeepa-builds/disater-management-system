export type RiskLevel = "High" | "Medium" | "Low";

export type AgentId =
  | "image_analysis"
  | "damage_assessment"
  | "geospatial_analysis"
  | "prioritisation"
  | "emergency_response";

export type AgentStatus = "idle" | "running" | "completed" | "error";

export interface AgentExecution {
  id: AgentId;
  order: number;
  name: string;
  role: string;
  status: AgentStatus;
  durationMs?: number;
  summary: string;
  findings: string[];
  confidence: number;
  timestamp?: string;
}

export interface DamageMetric {
  label: string;
  value: string;
}

export interface DamageDomain {
  severityScore: number;
  riskLevel: RiskLevel;
  statusLabel: string;
  metrics: DamageMetric[];
  observations: string[];
}

export interface AffectedLocation {
  id: string;
  name: string;
  sectorCode: string;
  riskLevel: RiskLevel;
  lat: number;
  lng: number;
  x: number;
  y: number;
  hazardType: "Flood" | "Structural" | "Roadway" | "Multi-Hazard";
  estimatedAffected: number;
  accessStatus: "Blocked" | "Restricted" | "Passable";
  description: string;
  assignedCentreId: string;
}

export interface EmergencyCentre {
  id: string;
  name: string;
  type: "Hospital" | "Fire & Rescue" | "Relief Shelter" | "Helipad Staging";
  lat: number;
  lng: number;
  x: number;
  y: number;
  status: "Operational" | "At Capacity" | "Staging";
  availableUnits: number;
  distanceKm: string;
  capabilities: string[];
}

export type DispatchStatus = "Recommended" | "Dispatched" | "En Route" | "Completed";

export interface RescueRecommendation {
  id: string;
  title: string;
  priority: RiskLevel;
  targetLocationId: string;
  targetLocationName: string;
  assignedCentreId: string;
  assignedCentreName: string;
  assignedUnit: string;
  etaMinutes: number;
  actionSteps: string[];
  dispatchStatus: DispatchStatus;
}

export interface DisasterAssessment {
  id: string;
  title: string;
  incidentCode: string;
  isDemo: boolean;
  analyzedAt: string;
  imageUrl: string;
  imageSourceLabel: string;
  disasterType: string;
  overallRisk: RiskLevel;
  overallSeverityIndex: number;
  executiveSummary: string;
  regionName: string;
  coordinateSource?: "demo" | "supplied" | "ai_inferred";
  centerCoordinates: {
    lat: number;
    lng: number;
  };
  floodDamage: DamageDomain;
  buildingDamage: DamageDomain;
  roadDamage: DamageDomain;
  agents: AgentExecution[];
  affectedLocations: AffectedLocation[];
  emergencyCentres: EmergencyCentre[];
  rescueRecommendations: RescueRecommendation[];
}

export type ActiveTab =
  | "overview"
  | "agents"
  | "map"
  | "dispatch"
  | "report";
