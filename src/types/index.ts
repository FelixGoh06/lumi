export type PageRoute = "dashboard" | "shield" | "studio" | "identities" | "audit";

export type PrismTheme = "system" | "crystal" | "alabaster" | "obsidian" | "charcoal";
export type PrismAccent = "cobalt" | "iris" | "amber" | "mono";

export type ShieldLevel = "L1" | "L2" | "L3";
export type L3Mode = "disguise" | "lock";
export type DisguiseTemplate = "vscode" | "terminal";
export type ThreatDirection = "none" | "left" | "right" | "both";
export type NameTagScope = "all" | "listed" | "whitelist" | "blacklist";
export type BlurStyle = "gaussian" | "pixelate" | "emoji";
export type PresetIconKey = "office" | "study" | "meeting" | "sleep" | "spark" | "code" | "lock";

export interface ScenePreset {
  id: string;
  label: string;
  desc: string;
  icon: PresetIconKey;
  builtin?: boolean;
  pinnedToHome: boolean;
  patch: Partial<AppSettings>;
  virtualCam: boolean;
}
export type RoleType = "owner" | "trusted" | "blacklist";
export type ShieldState = "safe" | "warning" | "triggered";
export type CameraMode = "idle" | "active";
export type EventType =
  | "peeking_l1"
  | "peeking_l2"
  | "peeking_l3"
  | "blacklist_alert"
  | "mosaic_export";

export interface AppSettings {
  shield_enabled: boolean;
  shield_level: ShieldLevel;
  l3_mode: L3Mode;
  disguise_template: DisguiseTemplate;
  away_auto_lock: boolean;
  away_lock_seconds: number;
  target_app: string;
  mute_audio: boolean;
  pause_media: boolean;
  anti_comeback: boolean;
  resume_shortcut: string;
  min_area_ratio: number;
  debounce_frames: number;
  peeking_dwell_seconds: number;
  owner_seat_guard: boolean;
  ignore_back_of_head: boolean;
  similarity_threshold: number;
  auto_burn_24h: boolean;
  stealth_preview: boolean;
  show_name_tags: boolean;
  name_tag_scope: NameTagScope;
  blur_style: BlurStyle;
  blur_strength: number;
  bbox_expand_ratio: number;
  camera_index: number;
  virtual_cam_enabled: boolean;
  gpu_acceleration: boolean;
}

export interface DetectedFace {
  track_id: number;
  identity_id: number | null;
  name: string;
  role_type: RoleType | "stranger";
  similarity: number;
  bbox: [number, number, number, number];
  lost_frames?: number;
  intent_label?: string;
  identity_held?: boolean;
}

export interface TelemetryEvent {
  type: "telemetry";
  fps: number;
  cpu_percent: number;
  mode: CameraMode;
  shield_state: ShieldState;
  shield_locked: boolean;
  area_clear: boolean;
  shield_enabled: boolean;
  virtual_cam_enabled: boolean;
  virtual_cam_device: string | null;
  camera_available: boolean;
  camera_error: string | null;
  camera_index?: number;
  camera_backend?: string | null;
  live_masked_count: number;
  detected_faces: DetectedFace[];
  providers: string[];
  face_detector_model?: string;
  recognizer_model?: string;
  embedding_dim?: number;
  threat_score?: number;
  owner_seated?: boolean;
  threat_direction?: ThreatDirection;
}

export interface ShieldTriggerEvent {
  type: "shield_trigger";
  level: ShieldLevel;
  reason: "stranger_detected" | "blacklist_detected";
  direction?: ThreatDirection;
  stranger_count: number;
  action_taken: string;
  snapshot_path: string | null;
  snapshot_url: string | null;
  timestamp: string;
}

export interface AreaClearEvent {
  type: "area_clear";
  shield_locked: boolean;
  message: string;
  timestamp: string;
}

export interface AwayLockEvent {
  type: "away_lock";
  away_seconds: number;
  timestamp: string;
}

export type EngineWsMessage =
  | TelemetryEvent
  | ShieldTriggerEvent
  | AreaClearEvent
  | AwayLockEvent;

export interface WeeklyAuditDay {
  date: string;
  label: string;
  peeking_count: number;
  masked_count: number;
}

export interface DashboardStats {
  today_blocked: number;
  total_masked_people: number;
  total_identities: number;
  enabled_identities: number;
}

export interface EngineStatusResponse extends TelemetryEvent {
  platform: string;
  stats: DashboardStats;
}

export interface Identity {
  id: number;
  name: string;
  role_type: RoleType;
  enabled: boolean;
  avatar_path: string | null;
  avatar_url: string | null;
  note: string;
  created_at: string;
  embedding_dim?: number;
  template_count?: number;
}

export interface PrivacyEvent {
  event_id: number;
  event_type: EventType;
  stranger_count: number;
  action_taken: string;
  snapshot_path: string | null;
  snapshot_url: string | null;
  handled: boolean;
  created_at: string;
}

export interface PrivacyEventsPage {
  items: PrivacyEvent[];
  total: number;
  limit: number;
  offset: number;
}

export interface VirtualCamResult {
  ok: boolean;
  enabled: boolean;
  device?: string | null;
  error_code?: string;
  message: string;
  install_guide?: string;
}

export interface VideoTaskStatus {
  task_id: string;
  input_filename: string;
  status: "queued" | "processing" | "muxing" | "completed" | "failed";
  progress: number;
  total_frames: number;
  processed_frames: number;
  eta_seconds: number | null;
  protected_faces: number;
  output_path: string | null;
  output_filename: string | null;
  output_url: string | null;
  error: string | null;
  blur_style: BlurStyle;
  blur_strength: number;
  bbox_expand_ratio: number;
  created_at: string;
}

export interface FrameSnapshotResponse {
  image_base64: string;
  face_detected: boolean;
  face_count: number;
  primary_bbox: [number, number, number, number] | null;
  quality_score?: number;
  quality_hint?: string;
  is_low_quality?: boolean;
  is_partial?: boolean;
  signed_yaw?: number;
}

export interface WindowInfo {
  app_name: string;
  window_title: string;
}

export interface PermissionStatus {
  platform: string;
  camera_granted: boolean;
  accessibility_granted: boolean;
  camera_message: string;
  accessibility_message: string;
}

export interface SidecarStatus {
  running: boolean;
  port: number;
  exit_code: number | null;
  error: string | null;
  log_path: string | null;
}

export interface ToastItem {
  id: string;
  type: "info" | "success" | "warning" | "error";
  title: string;
  description?: string;
}
