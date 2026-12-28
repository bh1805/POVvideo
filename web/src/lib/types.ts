export type UserRole = "admin" | "qa" | "annotator" | "collector";

export type ClipStatus =
  | "uploaded"
  | "processing"
  | "pre_qa_failed"
  | "ready_for_annotation"
  | "in_annotation"
  | "in_qa"
  | "approved"
  | "rejected";

export type HandUsed = "left" | "right" | "both";
export type AnnotationOutcome = "success" | "failure" | "recovery";

export type ProfileRow = {
  id: string;
  email: string;
  full_name: string | null;
  role: UserRole;
  rate_per_accepted_hour_usd: number;
  active: boolean;
  created_at: string;
};

export type ProtocolRow = {
  id: string;
  title: string;
  vertical: string;
  instructions_md: string;
  min_fps: number;
  min_height: number;
  min_hand_visibility_pct: number;
  max_blur_fail_pct: number;
  allowed_verbs: string[];
  active: boolean;
  created_at: string;
};

export type ClipRow = {
  id: string;
  protocol_id: string | null;
  collector_id: string | null;
  r2_raw_key: string;
  r2_proxy_key: string | null;
  duration_sec: number | null;
  fps: number | null;
  width: number | null;
  height: number | null;
  status: ClipStatus;
  qa_metrics: Record<string, unknown>;
  rejection_reason: string | null;
  assigned_annotator_id: string | null;
  reviewed_by_id: string | null;
  created_at: string;
  updated_at: string;
};

export type AnnotationRow = {
  id: string;
  clip_id: string;
  annotator_id: string | null;
  start_sec: number;
  end_sec: number;
  subtask_label: string;
  action_verb: string;
  target_object: string;
  hand_used: HandUsed;
  outcome: AnnotationOutcome;
  notes: string | null;
  created_at: string;
};

export type PilotResolution = "720p" | "1080p" | "1440p" | "4k";
export type PilotDeliveryFormat =
  | "parquet_mp4"
  | "webdataset"
  | "lerobot_v2"
  | "custom";
export type PilotLeadStatus =
  | "new"
  | "reviewing"
  | "scoped"
  | "accepted"
  | "archived";

export type PilotLeadRow = {
  id: string;
  lab_name: string;
  contact_name: string;
  contact_email: string;
  vertical: string;
  target_hours: number;
  min_resolution: PilotResolution;
  min_fps: 24 | 30 | 60;
  delivery_format: PilotDeliveryFormat;
  use_case_notes: string;
  status: PilotLeadStatus;
  created_at: string;
  updated_at: string;
};

export type PublicShowcaseProtocol = {
  id: string;
  title: string;
  vertical: string;
  min_fps: number;
  min_height: number;
  min_hand_visibility_pct: number;
  max_blur_fail_pct: number;
  allowed_verbs: string[];
  instructions_md: string;
};

export type PublicShowcaseSnapshot = {
  generated_at: string;
  active_protocols: number;
  total_clips: number;
  ready_or_in_pipeline_clips: number;
  approved_clips: number;
  approved_hours: number;
  total_annotations: number;
  unique_verbs: number;
  avg_hand_visibility_pct: number | null;
  avg_blur_fail_pct: number | null;
  protocols: PublicShowcaseProtocol[];
};

export type Database = {
  public: {
    Tables: {
      profiles: {
        Row: ProfileRow;
        Insert: {
          id: string;
          email: string;
          full_name?: string | null;
          role: UserRole;
          rate_per_accepted_hour_usd?: number;
          active?: boolean;
          created_at?: string;
        };
        Update: {
          email?: string;
          full_name?: string | null;
          role?: UserRole;
          rate_per_accepted_hour_usd?: number;
          active?: boolean;
        };
        Relationships: [];
      };
      protocols: {
        Row: ProtocolRow;
        Insert: {
          id?: string;
          title: string;
          vertical: string;
          instructions_md: string;
          min_fps?: number;
          min_height?: number;
          min_hand_visibility_pct?: number;
          max_blur_fail_pct?: number;
          allowed_verbs: string[];
          active?: boolean;
          created_at?: string;
        };
        Update: {
          title?: string;
          vertical?: string;
          instructions_md?: string;
          min_fps?: number;
          min_height?: number;
          min_hand_visibility_pct?: number;
          max_blur_fail_pct?: number;
          allowed_verbs?: string[];
          active?: boolean;
        };
        Relationships: [];
      };
      clips: {
        Row: ClipRow;
        Insert: {
          id?: string;
          protocol_id?: string | null;
          collector_id?: string | null;
          r2_raw_key: string;
          r2_proxy_key?: string | null;
          duration_sec?: number | null;
          fps?: number | null;
          width?: number | null;
          height?: number | null;
          status?: ClipStatus;
          qa_metrics?: Record<string, unknown>;
          rejection_reason?: string | null;
          assigned_annotator_id?: string | null;
          reviewed_by_id?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          protocol_id?: string | null;
          r2_proxy_key?: string | null;
          duration_sec?: number | null;
          fps?: number | null;
          width?: number | null;
          height?: number | null;
          status?: ClipStatus;
          qa_metrics?: Record<string, unknown>;
          rejection_reason?: string | null;
          assigned_annotator_id?: string | null;
          reviewed_by_id?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "clips_protocol_id_fkey";
            columns: ["protocol_id"];
            isOneToOne: false;
            referencedRelation: "protocols";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "clips_collector_id_fkey";
            columns: ["collector_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      annotations: {
        Row: AnnotationRow;
        Insert: {
          id?: string;
          clip_id: string;
          annotator_id?: string | null;
          start_sec: number;
          end_sec: number;
          subtask_label: string;
          action_verb: string;
          target_object: string;
          hand_used: HandUsed;
          outcome: AnnotationOutcome;
          notes?: string | null;
          created_at?: string;
        };
        Update: {
          start_sec?: number;
          end_sec?: number;
          subtask_label?: string;
          action_verb?: string;
          target_object?: string;
          hand_used?: HandUsed;
          outcome?: AnnotationOutcome;
          notes?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "annotations_clip_id_fkey";
            columns: ["clip_id"];
            isOneToOne: false;
            referencedRelation: "clips";
            referencedColumns: ["id"];
          },
        ];
      };
      pilot_leads: {
        Row: PilotLeadRow;
        Insert: {
          id?: string;
          lab_name: string;
          contact_name: string;
          contact_email: string;
          vertical: string;
          target_hours?: number;
          min_resolution?: PilotResolution;
          min_fps?: 24 | 30 | 60;
          delivery_format?: PilotDeliveryFormat;
          use_case_notes?: string;
          status?: PilotLeadStatus;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          lab_name?: string;
          contact_name?: string;
          contact_email?: string;
          vertical?: string;
          target_hours?: number;
          min_resolution?: PilotResolution;
          min_fps?: 24 | 30 | 60;
          delivery_format?: PilotDeliveryFormat;
          use_case_notes?: string;
          status?: PilotLeadStatus;
          updated_at?: string;
        };
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: {
      claim_next_clip: {
        Args: { p_annotator_id: string };
        Returns: ClipRow[];
      };
      get_public_showcase_snapshot: {
        Args: Record<string, never>;
        Returns: PublicShowcaseSnapshot;
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
};
