import type { ClipStatus, UserRole } from "@/lib/types";

export const STORAGE_BUCKET = "pov-clips";
// Supabase Free plan enforces a 50 MB global Storage upload cap per file.
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
export const MAX_UPLOAD_LABEL = "50 MB";

export const ROLE_HOME: Record<UserRole, string> = {
  admin: "/admin",
  qa: "/qa",
  annotator: "/annotator",
  collector: "/collector",
};

export interface NavItem {
  href: string;
  label: string;
}

export const ROLE_NAV_LINKS: Record<UserRole, NavItem[]> = {
  admin: [
    { href: "/admin", label: "Admin" },
    { href: "/qa", label: "QA" },
    { href: "/annotator", label: "Annotator" },
    { href: "/collector", label: "Collector" },
  ],
  qa: [{ href: "/qa", label: "QA Queue" }],
  annotator: [{ href: "/annotator", label: "Annotator" }],
  collector: [{ href: "/collector", label: "Collector" }],
};

export const PROTECTED_PREFIXES = [
  "/collector",
  "/annotator",
  "/qa",
  "/admin",
] as const;

export const CLIP_STATUS_ORDER: ClipStatus[] = [
  "uploaded",
  "processing",
  "pre_qa_failed",
  "ready_for_annotation",
  "in_annotation",
  "in_qa",
  "approved",
  "rejected",
];

export const CLIP_STATUS_META: Record<
  ClipStatus,
  { label: string; className: string; dotClassName: string }
> = {
  uploaded: {
    label: "Uploaded",
    className: "border-zinc-700 bg-zinc-800/70 text-zinc-300",
    dotClassName: "bg-zinc-400",
  },
  processing: {
    label: "Processing",
    className: "border-sky-900/80 bg-sky-950/60 text-sky-300",
    dotClassName: "bg-sky-400",
  },
  pre_qa_failed: {
    label: "Pre-QA Failed",
    className: "border-red-900/80 bg-red-950/60 text-red-300",
    dotClassName: "bg-red-400",
  },
  ready_for_annotation: {
    label: "Ready",
    className: "border-amber-900/80 bg-amber-950/60 text-amber-300",
    dotClassName: "bg-amber-400",
  },
  in_annotation: {
    label: "In Annotation",
    className: "border-cyan-900/80 bg-cyan-950/60 text-cyan-300",
    dotClassName: "bg-cyan-400",
  },
  in_qa: {
    label: "In QA",
    className: "border-orange-900/80 bg-orange-950/60 text-orange-300",
    dotClassName: "bg-orange-400",
  },
  approved: {
    label: "Approved",
    className: "border-emerald-900/80 bg-emerald-950/60 text-emerald-300",
    dotClassName: "bg-emerald-400",
  },
  rejected: {
    label: "Rejected",
    className: "border-rose-900/80 bg-rose-950/60 text-rose-300",
    dotClassName: "bg-rose-400",
  },
};

export const ROLE_BADGE_CLASS: Record<UserRole, string> = {
  admin: "border-zinc-600 bg-zinc-800 text-zinc-100",
  qa: "border-amber-900/80 bg-amber-950/60 text-amber-300",
  annotator: "border-sky-900/80 bg-sky-950/60 text-sky-300",
  collector: "border-emerald-900/80 bg-emerald-950/60 text-emerald-300",
};

export function isUserRole(value: unknown): value is UserRole {
  return (
    value === "admin" ||
    value === "qa" ||
    value === "annotator" ||
    value === "collector"
  );
}

export function canAccessPath(role: UserRole, pathname: string): boolean {
  if (role === "admin") {
    return true;
  }
  const home = ROLE_HOME[role];
  return pathname === home || pathname.startsWith(`${home}/`);
}
