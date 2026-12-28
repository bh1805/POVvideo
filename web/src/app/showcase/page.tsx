import Link from "next/link";
import {
  ArrowRight,
  CheckCircle2,
  Database,
  Download,
  Eye,
  FileJson,
  FileText,
  Film,
  Layers,
  ShieldCheck,
  Tags,
} from "lucide-react";
import { MarkdownView } from "@/components/markdown-view";
import { PilotIntakeForm } from "@/components/showcase/pilot-intake-form";
import { STORAGE_BUCKET } from "@/lib/constants";
import {
  ANNOTATIONS_PARQUET_SCHEMA,
  CLIPS_PARQUET_SCHEMA,
  fetchPublicShowcaseSnapshot,
} from "@/lib/showcase";
import { formatTimestamp } from "@/lib/format";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Robotics Lab Showcase · POV Data Ops",
  description:
    "Live egocentric manipulation video pipeline metrics, downloadable Parquet dataset spec, and 50-hour paid pilot intake.",
};

const PIPELINE_STAGES = [
  {
    step: "01",
    title: "Protocol Capture",
    body: "Collectors upload raw egocentric MP4 clips directly into private Supabase Storage under strict user-scoped prefixes.",
    icon: Film,
  },
  {
    step: "02",
    title: "Auto-QA & Privacy Proxy",
    body: "Python worker samples frames at 3 FPS for Laplacian blur, brightness, FPS/height, and MediaPipe hand visibility, then emits a face-blurred 720p H.264 GOP-15 proxy.",
    icon: Eye,
  },
  {
    step: "03",
    title: "Temporal Annotation",
    body: "Dedicated annotators claim clips atomically and label contiguous start/end subtasks using DB-enforced action verbs, hand side, and outcome tags.",
    icon: Tags,
  },
  {
    step: "04",
    title: "QA & Parquet Delivery",
    body: "QA reviewers approve or send clips back with notes. Approved datasets export directly to clips.parquet, annotations.parquet, and manifest.json.",
    icon: Database,
  },
];

export default async function ShowcasePage() {
  let snapshotError: string | null = null;
  let snapshot = null;

  try {
    snapshot = await fetchPublicShowcaseSnapshot();
  } catch (err) {
    snapshotError =
      err instanceof Error ? err.message : "Unable to load live metrics.";
  }

  const defaultVertical = snapshot?.protocols[0]?.vertical ?? "laundry";

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 border-b border-zinc-800/90 bg-zinc-950/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4 sm:px-6">
          <Link href="/showcase" className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded border border-zinc-700 bg-zinc-900">
              <div className="h-2.5 w-2.5 rounded-sm border-2 border-zinc-200" />
            </div>
            <span className="font-mono text-xs font-semibold uppercase tracking-[0.16em] text-zinc-100">
              POV Data Ops
            </span>
          </Link>

          <nav className="flex items-center gap-3 text-xs">
            <a
              href="#metrics"
              className="hidden text-zinc-400 transition-colors hover:text-zinc-100 sm:inline"
            >
              Metrics
            </a>
            <a
              href="#protocols"
              className="hidden text-zinc-400 transition-colors hover:text-zinc-100 sm:inline"
            >
              Protocols
            </a>
            <a
              href="#spec"
              className="hidden text-zinc-400 transition-colors hover:text-zinc-100 sm:inline"
            >
              Schema
            </a>
            <a
              href="#pilot-form"
              className="rounded-md border border-zinc-200 bg-zinc-100 px-3 py-1.5 font-semibold text-zinc-950 transition-colors hover:bg-white"
            >
              Request Pilot
            </a>
            <Link
              href="/login"
              className="rounded-md border border-zinc-800 bg-zinc-900 px-3 py-1.5 font-medium text-zinc-300 transition-colors hover:border-zinc-700 hover:text-zinc-100"
            >
              Operator Login
            </Link>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-14 px-4 py-10 sm:px-6 sm:py-14">
        {/* Hero */}
        <section className="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-end">
          <div className="space-y-5 lg:col-span-8">
            <div className="inline-flex items-center gap-2 rounded-full border border-emerald-900/80 bg-emerald-950/50 px-3 py-1 font-mono text-[11px] text-emerald-300">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              Live Supabase Telemetry · Private Bucket{" "}
              <code className="font-semibold text-emerald-200">{STORAGE_BUCKET}</code>
            </div>

            <h1 className="text-3xl font-semibold tracking-tight text-zinc-100 sm:text-4xl">
              QA-verified egocentric video datasets for dexterous robotics labs.
            </h1>

            <p className="max-w-2xl text-sm leading-relaxed text-zinc-400">
              Structured first-person manipulation footage collected against
              explicit task protocols, automatically screened for sharpness,
              exposure, and hand visibility, face-blurred at proxy transcode, and
              delivered with contiguous temporal subtask annotations in Parquet.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <a
                href="#pilot-form"
                className="inline-flex items-center gap-2 rounded-md border border-zinc-200 bg-zinc-100 px-4 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-white"
              >
                Scope a 50-Hour Paid Pilot
                <ArrowRight className="h-3.5 w-3.5" />
              </a>
              <a
                href="/api/showcase/spec?format=json"
                className="inline-flex items-center gap-2 rounded-md border border-zinc-700 bg-zinc-900 px-3.5 py-2 font-mono text-xs text-zinc-200 transition-colors hover:border-zinc-500 hover:bg-zinc-800"
              >
                <FileJson className="h-3.5 w-3.5" />
                Download Spec (.json)
              </a>
              <a
                href="/api/showcase/spec?format=md"
                className="inline-flex items-center gap-2 rounded-md border border-zinc-800 bg-zinc-950 px-3.5 py-2 font-mono text-xs text-zinc-300 transition-colors hover:border-zinc-600 hover:text-zinc-100"
              >
                <FileText className="h-3.5 w-3.5" />
                Download Spec (.md)
              </a>
            </div>
          </div>

          <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-4 lg:col-span-4">
            <p className="font-mono text-[10px] uppercase tracking-wider text-zinc-500">
              50-Hour Pilot Snapshot
            </p>
            <ul className="mt-3 space-y-2.5 text-xs text-zinc-300">
              <li className="flex items-start gap-2">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                <span>Custom capture protocol &amp; controlled verb taxonomy</span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                <span>1080p+ / 30 FPS raw MP4 + face-blurred 720p GOP-15 proxy</span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                <span>Automated hand-visibility, blur, and exposure QA logs</span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                <span>Parquet + JSON manifest ready for VLA / policy training</span>
              </li>
            </ul>
          </div>
        </section>

        {/* Live Metrics */}
        <section id="metrics" className="space-y-4">
          <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-end">
            <div>
              <h2 className="text-lg font-semibold tracking-tight text-zinc-100">
                Live Pipeline Metrics
              </h2>
              <p className="text-xs text-zinc-400">
                Aggregate, non-PII counts queried live from Postgres via{" "}
                <code className="font-mono text-zinc-300">
                  get_public_showcase_snapshot()
                </code>
                .
              </p>
            </div>
            {snapshot ? (
              <p className="font-mono text-[11px] tabular-nums text-zinc-500">
                Updated {formatTimestamp(snapshot.generated_at)}
              </p>
            ) : null}
          </div>

          {snapshotError ? (
            <div
              role="alert"
              className="rounded-lg border border-red-900/70 bg-red-950/40 px-4 py-3 text-xs text-red-300"
            >
              Failed to load live pipeline metrics: {snapshotError}
            </div>
          ) : snapshot ? (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
              <MetricCard
                label="Active Protocols"
                value={String(snapshot.active_protocols)}
                sub="Published specs"
              />
              <MetricCard
                label="Approved Hours"
                value={snapshot.approved_hours.toFixed(2)}
                sub={`${snapshot.approved_clips} approved clip${snapshot.approved_clips === 1 ? "" : "s"}`}
                accent="emerald"
              />
              <MetricCard
                label="Total Clips"
                value={String(snapshot.total_clips)}
                sub={`${snapshot.ready_or_in_pipeline_clips} in pipeline`}
              />
              <MetricCard
                label="Annotations"
                value={String(snapshot.total_annotations)}
                sub="Temporal segments"
              />
              <MetricCard
                label="Verb Vocabulary"
                value={String(snapshot.unique_verbs)}
                sub="DB-enforced verbs"
              />
              <MetricCard
                label="Avg Hand Vis"
                value={
                  snapshot.avg_hand_visibility_pct !== null
                    ? `${snapshot.avg_hand_visibility_pct.toFixed(1)}%`
                    : "—"
                }
                sub={
                  snapshot.avg_blur_fail_pct !== null
                    ? `Blur fail ${snapshot.avg_blur_fail_pct.toFixed(1)}%`
                    : "Awaiting QA runs"
                }
              />
            </div>
          ) : null}
        </section>

        {/* Pipeline Overview */}
        <section className="space-y-4">
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-zinc-400" />
            <h2 className="text-lg font-semibold tracking-tight text-zinc-100">
              End-to-End Quality Pipeline
            </h2>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-4">
            {PIPELINE_STAGES.map((stage) => {
              const Icon = stage.icon;
              return (
                <div
                  key={stage.step}
                  className="rounded-lg border border-zinc-800 bg-zinc-900/50 p-4"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[11px] font-semibold text-zinc-500">
                      STAGE {stage.step}
                    </span>
                    <Icon className="h-4 w-4 text-zinc-400" />
                  </div>
                  <h3 className="mt-3 text-sm font-semibold text-zinc-100">
                    {stage.title}
                  </h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
                    {stage.body}
                  </p>
                </div>
              );
            })}
          </div>
        </section>

        {/* Active Protocols */}
        <section id="protocols" className="space-y-4">
          <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-end">
            <div>
              <h2 className="text-lg font-semibold tracking-tight text-zinc-100">
                Active Collection Protocols
              </h2>
              <p className="text-xs text-zinc-400">
                Live specifications currently enforced on collector uploads and
                annotator action labels.
              </p>
            </div>
            <span className="font-mono text-xs tabular-nums text-zinc-500">
              {snapshot?.protocols.length ?? 0} active
            </span>
          </div>

          {!snapshot || snapshot.protocols.length === 0 ? (
            <div className="rounded-lg border border-zinc-800 bg-zinc-900/40 px-5 py-8 text-center text-xs text-zinc-500">
              No active protocols are currently published.
            </div>
          ) : (
            <div className="space-y-4">
              {snapshot.protocols.map((protocol) => (
                <article
                  key={protocol.id}
                  className="overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900/50"
                >
                  <div className="flex flex-col justify-between gap-3 border-b border-zinc-800 bg-zinc-950/70 px-5 py-4 sm:flex-row sm:items-center">
                    <div>
                      <h3 className="text-sm font-semibold text-zinc-100">
                        {protocol.title}
                      </h3>
                      <p className="mt-0.5 font-mono text-[11px] text-zinc-500">
                        vertical: {protocol.vertical} · id: {protocol.id}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2 font-mono text-[11px] tabular-nums">
                      <span className="rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-zinc-300">
                        ≥ {protocol.min_height}p
                      </span>
                      <span className="rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-zinc-300">
                        ≥ {protocol.min_fps} fps
                      </span>
                      <span className="rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-emerald-300">
                        hands ≥ {Number(protocol.min_hand_visibility_pct).toFixed(0)}%
                      </span>
                      <span className="rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-zinc-300">
                        blur ≤ {Number(protocol.max_blur_fail_pct).toFixed(0)}%
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-6 p-5 lg:grid-cols-12">
                    <div className="lg:col-span-8">
                      <MarkdownView content={protocol.instructions_md} />
                    </div>
                    <div className="space-y-3 border-t border-zinc-800 pt-4 lg:col-span-4 lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0">
                      <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                        Controlled Action Verbs
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {protocol.allowed_verbs.map((verb) => (
                          <span
                            key={verb}
                            className="rounded border border-zinc-700 bg-zinc-950 px-2 py-0.5 font-mono text-[11px] text-zinc-200"
                          >
                            {verb}
                          </span>
                        ))}
                      </div>
                      <p className="text-[11px] leading-relaxed text-zinc-500">
                        Enforced by a Postgres trigger on{" "}
                        <code className="font-mono text-zinc-400">
                          public.annotations
                        </code>{" "}
                        so every exported row matches your taxonomy.
                      </p>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>

        {/* Downloadable Dataset Spec */}
        <section id="spec" className="space-y-4">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
            <div>
              <h2 className="text-lg font-semibold tracking-tight text-zinc-100">
                Dataset Delivery Specification
              </h2>
              <p className="text-xs text-zinc-400">
                Exact Parquet schema emitted by{" "}
                <code className="font-mono text-zinc-300">
                  worker/export_dataset.py
                </code>
                .
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <a
                href="/api/showcase/spec?format=json"
                className="inline-flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3 py-1.5 font-mono text-[11px] text-zinc-200 transition-colors hover:border-zinc-500 hover:bg-zinc-800"
              >
                <Download className="h-3.5 w-3.5" />
                JSON Spec
              </a>
              <a
                href="/api/showcase/spec?format=md"
                className="inline-flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3 py-1.5 font-mono text-[11px] text-zinc-200 transition-colors hover:border-zinc-500 hover:bg-zinc-800"
              >
                <Download className="h-3.5 w-3.5" />
                Markdown Spec
              </a>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <SchemaTable
              filename="clips.parquet"
              columns={CLIPS_PARQUET_SCHEMA}
            />
            <SchemaTable
              filename="annotations.parquet"
              columns={ANNOTATIONS_PARQUET_SCHEMA}
            />
          </div>
        </section>

        {/* 50-Hour Paid Pilot Intake Form */}
        <section
          id="pilot-form"
          className="overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900/60"
        >
          <div className="grid grid-cols-1 lg:grid-cols-12">
            <div className="border-b border-zinc-800 bg-zinc-950/70 p-6 lg:col-span-4 lg:border-b-0 lg:border-r">
              <div className="inline-flex items-center gap-1.5 font-mono text-[11px] text-emerald-400">
                <ShieldCheck className="h-3.5 w-3.5" />
                Paid Pilot Intake
              </div>
              <h2 className="mt-2 text-lg font-semibold tracking-tight text-zinc-100">
                Start a 50-Hour Pilot
              </h2>
              <p className="mt-2 text-xs leading-relaxed text-zinc-400">
                Share your manipulation vertical, frame-rate floor, and target
                dataset format. We configure a dedicated protocol, calibrate QA
                thresholds, and deliver a verified sample batch before scaling.
              </p>

              <dl className="mt-6 space-y-3 border-t border-zinc-800 pt-4 font-mono text-[11px]">
                <div className="flex justify-between gap-2">
                  <dt className="text-zinc-500">Default Pilot</dt>
                  <dd className="text-zinc-200">50 accepted hrs</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-zinc-500">Video Storage</dt>
                  <dd className="text-zinc-200">Private Supabase Storage</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-zinc-500">Privacy</dt>
                  <dd className="text-zinc-200">Automated face blur</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-zinc-500">Labels</dt>
                  <dd className="text-zinc-200">Verb · Hand · Outcome</dd>
                </div>
              </dl>
            </div>

            <div className="p-6 lg:col-span-8">
              <PilotIntakeForm defaultVertical={defaultVertical} />
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-zinc-900 py-6">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-2 px-4 font-mono text-[11px] text-zinc-600 sm:flex-row sm:px-6">
          <span>POV Data Ops · Egocentric Robotics Video Platform</span>
          <div className="flex items-center gap-4">
            <a href="/api/showcase/spec?format=json" className="hover:text-zinc-400">
              Spec JSON
            </a>
            <Link href="/login" className="hover:text-zinc-400">
              Operator Console
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}

function MetricCard({
  label,
  value,
  sub,
  accent,
}: {
  label: string;
  value: string;
  sub: string;
  accent?: "emerald";
}) {
  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-4">
      <p className="text-[10px] font-medium uppercase tracking-wider text-zinc-500">
        {label}
      </p>
      <p
        className={`mt-2 font-mono text-2xl font-semibold tabular-nums ${
          accent === "emerald" ? "text-emerald-400" : "text-zinc-100"
        }`}
      >
        {value}
      </p>
      <p className="mt-1 font-mono text-[11px] tabular-nums text-zinc-500">
        {sub}
      </p>
    </div>
  );
}

function SchemaTable({
  filename,
  columns,
}: {
  filename: string;
  columns: { name: string; type: string; description: string }[];
}) {
  return (
    <div className="overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900/50">
      <div className="flex items-center justify-between border-b border-zinc-800 bg-zinc-950/70 px-4 py-2.5">
        <span className="font-mono text-xs font-semibold text-zinc-200">
          {filename}
        </span>
        <span className="font-mono text-[10px] tabular-nums text-zinc-500">
          {columns.length} columns
        </span>
      </div>
      <div className="max-h-80 overflow-auto">
        <table className="w-full border-collapse text-left text-[11px]">
          <thead className="sticky top-0 bg-zinc-950 text-[10px] uppercase tracking-wider text-zinc-500">
            <tr className="border-b border-zinc-800">
              <th className="px-3 py-2 font-medium">Column</th>
              <th className="px-3 py-2 font-medium">Type</th>
              <th className="px-3 py-2 font-medium">Description</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-800/60">
            {columns.map((col) => (
              <tr key={col.name} className="hover:bg-zinc-900/80">
                <td className="whitespace-nowrap px-3 py-2 font-mono text-zinc-200">
                  {col.name}
                </td>
                <td className="whitespace-nowrap px-3 py-2 font-mono text-zinc-400">
                  {col.type}
                </td>
                <td className="px-3 py-2 text-zinc-400">{col.description}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
