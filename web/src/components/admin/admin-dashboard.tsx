"use client";

import { useMemo, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Plus,
  Power,
  X,
} from "lucide-react";
import { CLIP_STATUS_META, CLIP_STATUS_ORDER } from "@/lib/constants";
import {
  escapeCsvCell,
  formatHours,
  formatPercent,
  formatUsd,
} from "@/lib/format";
import { createClient } from "@/lib/supabase/client";
import type { ClipRow, ProfileRow, ProtocolRow } from "@/lib/types";

interface AdminDashboardProps {
  initialProtocols: ProtocolRow[];
  clips: ClipRow[];
  profiles: ProfileRow[];
}

interface LedgerRow {
  collectorId: string;
  name: string;
  email: string;
  approvedClips: number;
  approvedSeconds: number;
  approvedHours: number;
  rate: number;
  owedUsd: number;
}

export function AdminDashboard({
  initialProtocols,
  clips,
  profiles,
}: AdminDashboardProps) {
  const router = useRouter();
  const [protocols, setProtocols] = useState<ProtocolRow[]>(initialProtocols);
  const [showNewForm, setShowNewForm] = useState(false);
  const [savingProtocol, setSavingProtocol] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  const [title, setTitle] = useState("");
  const [vertical, setVertical] = useState("");
  const [instructionsMd, setInstructionsMd] = useState("");
  const [minFps, setMinFps] = useState("30");
  const [minHeight, setMinHeight] = useState("1080");
  const [minHandVis, setMinHandVis] = useState("85");
  const [maxBlurFail, setMaxBlurFail] = useState("15");
  const [allowedVerbsInput, setAllowedVerbsInput] = useState(
    "reach, grasp, lift, fold, smooth, place, re-grasp",
  );
  const [activeOnCreate, setActiveOnCreate] = useState(true);

  const kpis = useMemo(() => {
    const rawSeconds = clips.reduce(
      (sum, c) => sum + (c.duration_sec !== null ? Number(c.duration_sec) : 0),
      0,
    );
    const approvedClips = clips.filter((c) => c.status === "approved");
    const rejectedClips = clips.filter((c) => c.status === "rejected");
    const approvedSeconds = approvedClips.reduce(
      (sum, c) => sum + (c.duration_sec !== null ? Number(c.duration_sec) : 0),
      0,
    );

    const autoQaEvaluated = clips.filter(
      (c) => c.status !== "uploaded" && c.status !== "processing",
    );
    const autoQaPassed = autoQaEvaluated.filter(
      (c) => c.status !== "pre_qa_failed",
    );
    const autoQaPassRate =
      autoQaEvaluated.length > 0
        ? (autoQaPassed.length / autoQaEvaluated.length) * 100
        : null;

    const humanReviewed = approvedClips.length + rejectedClips.length;
    const humanQaPassRate =
      humanReviewed > 0 ? (approvedClips.length / humanReviewed) * 100 : null;

    const statusCounts = Object.fromEntries(
      CLIP_STATUS_ORDER.map((status) => [status, 0]),
    ) as Record<(typeof CLIP_STATUS_ORDER)[number], number>;
    for (const clip of clips) {
      statusCounts[clip.status] += 1;
    }

    return {
      rawSeconds,
      approvedSeconds,
      autoQaPassRate,
      autoQaCount: autoQaEvaluated.length,
      humanQaPassRate,
      humanQaCount: humanReviewed,
      statusCounts,
    };
  }, [clips]);

  const ledger = useMemo<LedgerRow[]>(() => {
    const profileMap = new Map(profiles.map((p) => [p.id, p]));
    const buckets = new Map<
      string,
      { approvedClips: number; approvedSeconds: number }
    >();

    for (const profile of profiles) {
      if (profile.role === "collector") {
        buckets.set(profile.id, { approvedClips: 0, approvedSeconds: 0 });
      }
    }

    for (const clip of clips) {
      if (clip.status !== "approved" || !clip.collector_id) continue;
      const existing = buckets.get(clip.collector_id) ?? {
        approvedClips: 0,
        approvedSeconds: 0,
      };
      existing.approvedClips += 1;
      existing.approvedSeconds +=
        clip.duration_sec !== null ? Number(clip.duration_sec) : 0;
      buckets.set(clip.collector_id, existing);
    }

    const rows: LedgerRow[] = [];
    for (const [collectorId, stats] of buckets.entries()) {
      const profile = profileMap.get(collectorId);
      const rate = Number(profile?.rate_per_accepted_hour_usd ?? 6);
      const approvedHours = stats.approvedSeconds / 3600;
      const owedUsd = Number((approvedHours * rate).toFixed(2));
      rows.push({
        collectorId,
        name: profile?.full_name?.trim() || profile?.email || collectorId,
        email: profile?.email || "—",
        approvedClips: stats.approvedClips,
        approvedSeconds: stats.approvedSeconds,
        approvedHours,
        rate,
        owedUsd,
      });
    }

    return rows.sort((a, b) => b.owedUsd - a.owedUsd || a.name.localeCompare(b.name));
  }, [clips, profiles]);

  const totalOwedUsd = useMemo(
    () => ledger.reduce((sum, row) => sum + row.owedUsd, 0),
    [ledger],
  );

  const payableRows = useMemo(
    () => ledger.filter((row) => row.owedUsd > 0),
    [ledger],
  );

  function handleExportWiseCsv() {
    const header = "name,email,currency,amount";
    const lines = payableRows.map((row) =>
      [
        escapeCsvCell(row.name),
        escapeCsvCell(row.email),
        "USD",
        row.owedUsd.toFixed(2),
      ].join(","),
    );
    const csv = [header, ...lines].join("\r\n") + "\r\n";
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    const today = new Date().toISOString().slice(0, 10);
    anchor.href = url;
    anchor.download = `wise-payouts-${today}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  }

  async function handleToggleProtocol(protocol: ProtocolRow) {
    setFeedback(null);
    setTogglingId(protocol.id);
    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from("protocols")
        .update({ active: !protocol.active })
        .eq("id", protocol.id)
        .select("*")
        .single();

      if (error || !data) {
        throw new Error(error?.message ?? "Failed to update protocol status.");
      }

      setProtocols((prev) =>
        prev.map((item) => (item.id === protocol.id ? data : item)),
      );
      setFeedback({
        type: "success",
        message: `${data.title} is now ${data.active ? "active" : "inactive"}.`,
      });
      router.refresh();
    } catch (err) {
      setFeedback({
        type: "error",
        message: err instanceof Error ? err.message : "Failed to toggle protocol.",
      });
    } finally {
      setTogglingId(null);
    }
  }

  async function handleCreateProtocol(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFeedback(null);

    const parsedFps = Number.parseInt(minFps, 10);
    const parsedHeight = Number.parseInt(minHeight, 10);
    const parsedHandVis = Number.parseFloat(minHandVis);
    const parsedBlurFail = Number.parseFloat(maxBlurFail);
    const allowedVerbs = Array.from(
      new Set(
        allowedVerbsInput
          .split(",")
          .map((v) => v.trim())
          .filter(Boolean),
      ),
    );

    if (!title.trim() || !vertical.trim() || !instructionsMd.trim()) {
      setFeedback({
        type: "error",
        message: "Title, vertical, and markdown instructions are required.",
      });
      return;
    }
    if (!Number.isFinite(parsedFps) || parsedFps <= 0) {
      setFeedback({ type: "error", message: "min_fps must be a positive integer." });
      return;
    }
    if (!Number.isFinite(parsedHeight) || parsedHeight <= 0) {
      setFeedback({ type: "error", message: "min_height must be a positive integer." });
      return;
    }
    if (!Number.isFinite(parsedHandVis) || parsedHandVis < 0 || parsedHandVis > 100) {
      setFeedback({
        type: "error",
        message: "min_hand_visibility_pct must be between 0 and 100.",
      });
      return;
    }
    if (!Number.isFinite(parsedBlurFail) || parsedBlurFail < 0 || parsedBlurFail > 100) {
      setFeedback({
        type: "error",
        message: "max_blur_fail_pct must be between 0 and 100.",
      });
      return;
    }
    if (allowedVerbs.length === 0) {
      setFeedback({
        type: "error",
        message: "Provide at least one allowed action verb.",
      });
      return;
    }

    setSavingProtocol(true);
    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from("protocols")
        .insert({
          title: title.trim(),
          vertical: vertical.trim(),
          instructions_md: instructionsMd.trim(),
          min_fps: parsedFps,
          min_height: parsedHeight,
          min_hand_visibility_pct: parsedHandVis,
          max_blur_fail_pct: parsedBlurFail,
          allowed_verbs: allowedVerbs,
          active: activeOnCreate,
        })
        .select("*")
        .single();

      if (error || !data) {
        throw new Error(error?.message ?? "Failed to create protocol.");
      }

      setProtocols((prev) => [data, ...prev]);
      setTitle("");
      setVertical("");
      setInstructionsMd("");
      setMinFps("30");
      setMinHeight("1080");
      setMinHandVis("85");
      setMaxBlurFail("15");
      setActiveOnCreate(true);
      setShowNewForm(false);
      setFeedback({
        type: "success",
        message: `Created protocol "${data.title}".`,
      });
      router.refresh();
    } catch (err) {
      setFeedback({
        type: "error",
        message: err instanceof Error ? err.message : "Failed to create protocol.",
      });
    } finally {
      setSavingProtocol(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-zinc-100">
            Admin Dashboard
          </h1>
          <p className="mt-1 text-xs text-zinc-400">
            Pipeline yield metrics, capture protocols, and collector payouts.
          </p>
        </div>
        <p className="font-mono text-xs tabular-nums text-zinc-400">
          {clips.length} clips · {protocols.filter((p) => p.active).length} active protocols
        </p>
      </div>

      {/* Top KPI Cards */}
      <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-4">
          <p className="text-[11px] font-medium uppercase tracking-wider text-zinc-400">
            Total Raw Hours
          </p>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-zinc-100">
            {formatHours(kpis.rawSeconds)}
            <span className="ml-1 text-xs font-normal text-zinc-500">hrs</span>
          </p>
          <p className="mt-1 font-mono text-[11px] tabular-nums text-zinc-500">
            Across {clips.length} total clips
          </p>
        </div>

        <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-4">
          <p className="text-[11px] font-medium uppercase tracking-wider text-zinc-400">
            Auto-QA Pass Rate
          </p>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-zinc-100">
            {formatPercent(kpis.autoQaPassRate)}
          </p>
          <p className="mt-1 font-mono text-[11px] tabular-nums text-zinc-500">
            {kpis.autoQaCount} evaluated clip{kpis.autoQaCount === 1 ? "" : "s"}
          </p>
        </div>

        <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-4">
          <p className="text-[11px] font-medium uppercase tracking-wider text-zinc-400">
            Human QA Pass Rate
          </p>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-zinc-100">
            {formatPercent(kpis.humanQaPassRate)}
          </p>
          <p className="mt-1 font-mono text-[11px] tabular-nums text-zinc-500">
            {kpis.humanQaCount} reviewed clip{kpis.humanQaCount === 1 ? "" : "s"}
          </p>
        </div>

        <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-4">
          <p className="text-[11px] font-medium uppercase tracking-wider text-zinc-400">
            Total Approved Hours
          </p>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-emerald-400">
            {formatHours(kpis.approvedSeconds)}
            <span className="ml-1 text-xs font-normal text-zinc-500">hrs</span>
          </p>
          <p className="mt-1 font-mono text-[11px] tabular-nums text-zinc-500">
            Owed: {formatUsd(totalOwedUsd)}
          </p>
        </div>
      </section>

      {/* Compact Status Breakdown Strip */}
      <section className="rounded-lg border border-zinc-800 bg-zinc-900/40 px-4 py-3">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          {CLIP_STATUS_ORDER.map((status) => (
            <div key={status} className="flex items-center gap-2 font-mono text-[11px]">
              <span
                className={`h-1.5 w-1.5 rounded-full ${CLIP_STATUS_META[status].dotClassName}`}
              />
              <span className="text-zinc-400">{CLIP_STATUS_META[status].label}</span>
              <span className="tabular-nums text-zinc-100">
                {kpis.statusCounts[status]}
              </span>
            </div>
          ))}
        </div>
      </section>

      {feedback ? (
        <div
          role={feedback.type === "error" ? "alert" : "status"}
          className={`flex items-center gap-2 rounded-md border px-3 py-2 text-xs ${
            feedback.type === "error"
              ? "border-red-900/70 bg-red-950/50 text-red-300"
              : "border-emerald-900/70 bg-emerald-950/40 text-emerald-300"
          }`}
        >
          {feedback.type === "error" ? (
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          ) : (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          )}
          <span>{feedback.message}</span>
        </div>
      ) : null}

      {/* Protocol Manager */}
      <section className="overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900/60">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 px-5 py-3.5">
          <div>
            <h2 className="text-sm font-semibold text-zinc-100">
              Protocol Manager
            </h2>
            <p className="mt-0.5 text-xs text-zinc-400">
              Create capture protocols, tune Auto-QA thresholds, and toggle availability.
            </p>
          </div>

          <button
            id="toggle-new-protocol-btn"
            type="button"
            onClick={() => setShowNewForm((prev) => !prev)}
            className="inline-flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-zinc-800"
          >
            {showNewForm ? (
              <>
                <X className="h-3.5 w-3.5" />
                Close
              </>
            ) : (
              <>
                <Plus className="h-3.5 w-3.5" />
                New Protocol
              </>
            )}
          </button>
        </div>

        {showNewForm ? (
          <form
            onSubmit={handleCreateProtocol}
            className="border-b border-zinc-800 bg-zinc-950/80 p-5"
          >
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="space-y-1.5">
                <label
                  htmlFor="proto-title"
                  className="block text-xs font-medium text-zinc-300"
                >
                  Title
                </label>
                <input
                  id="proto-title"
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Kitchen Utensil Sorting POV"
                  className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-zinc-500 focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="proto-vertical"
                  className="block text-xs font-medium text-zinc-300"
                >
                  Vertical
                </label>
                <input
                  id="proto-vertical"
                  type="text"
                  required
                  value={vertical}
                  onChange={(e) => setVertical(e.target.value)}
                  placeholder="kitchen"
                  className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-zinc-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="proto-min-fps"
                  className="block font-mono text-[11px] text-zinc-400"
                >
                  min_fps
                </label>
                <input
                  id="proto-min-fps"
                  type="number"
                  min={1}
                  required
                  value={minFps}
                  onChange={(e) => setMinFps(e.target.value)}
                  className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-xs tabular-nums text-zinc-100 focus:border-zinc-500 focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="proto-min-height"
                  className="block font-mono text-[11px] text-zinc-400"
                >
                  min_height (px)
                </label>
                <input
                  id="proto-min-height"
                  type="number"
                  min={1}
                  required
                  value={minHeight}
                  onChange={(e) => setMinHeight(e.target.value)}
                  className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-xs tabular-nums text-zinc-100 focus:border-zinc-500 focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="proto-hand-vis"
                  className="block font-mono text-[11px] text-zinc-400"
                >
                  min_hand_visibility_pct
                </label>
                <input
                  id="proto-hand-vis"
                  type="number"
                  min={0}
                  max={100}
                  step="0.1"
                  required
                  value={minHandVis}
                  onChange={(e) => setMinHandVis(e.target.value)}
                  className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-xs tabular-nums text-zinc-100 focus:border-zinc-500 focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="proto-blur-fail"
                  className="block font-mono text-[11px] text-zinc-400"
                >
                  max_blur_fail_pct
                </label>
                <input
                  id="proto-blur-fail"
                  type="number"
                  min={0}
                  max={100}
                  step="0.1"
                  required
                  value={maxBlurFail}
                  onChange={(e) => setMaxBlurFail(e.target.value)}
                  className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-xs tabular-nums text-zinc-100 focus:border-zinc-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="mt-4 space-y-1.5">
              <label
                htmlFor="proto-verbs"
                className="block text-xs font-medium text-zinc-300"
              >
                Allowed Verbs (comma-separated)
              </label>
              <input
                id="proto-verbs"
                type="text"
                required
                value={allowedVerbsInput}
                onChange={(e) => setAllowedVerbsInput(e.target.value)}
                className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-100 focus:border-zinc-500 focus:outline-none"
              />
            </div>

            <div className="mt-4 space-y-1.5">
              <label
                htmlFor="proto-instructions"
                className="block text-xs font-medium text-zinc-300"
              >
                Instructions (Markdown)
              </label>
              <textarea
                id="proto-instructions"
                rows={4}
                required
                value={instructionsMd}
                onChange={(e) => setInstructionsMd(e.target.value)}
                placeholder={"## Framing\n- Keep both hands visible..."}
                className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-zinc-500 focus:outline-none"
              />
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-zinc-300">
                <input
                  type="checkbox"
                  checked={activeOnCreate}
                  onChange={(e) => setActiveOnCreate(e.target.checked)}
                  className="rounded border-zinc-700 bg-zinc-900"
                />
                Publish immediately as active
              </label>

              <button
                id="create-protocol-submit"
                type="submit"
                disabled={savingProtocol}
                className="rounded-md border border-zinc-200 bg-zinc-100 px-4 py-1.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-white disabled:opacity-50"
              >
                {savingProtocol ? "Creating..." : "Create Protocol"}
              </button>
            </div>
          </form>
        ) : null}

        <div className="overflow-x-auto">
          <table className="w-full min-w-[780px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-zinc-800 bg-zinc-950/70 text-[10px] uppercase tracking-wider text-zinc-500">
                <th className="px-4 py-2.5 font-medium">Protocol</th>
                <th className="px-4 py-2.5 font-medium">Thresholds</th>
                <th className="px-4 py-2.5 font-medium">Allowed Verbs</th>
                <th className="px-4 py-2.5 font-medium">State</th>
                <th className="px-4 py-2.5 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/70">
              {protocols.length === 0 ? (
                <tr>
                  <td
                    colSpan={5}
                    className="px-4 py-8 text-center text-xs text-zinc-500"
                  >
                    No protocols found. Create one above.
                  </td>
                </tr>
              ) : (
                protocols.map((protocol) => (
                  <tr
                    key={protocol.id}
                    className="transition-colors hover:bg-zinc-900/90"
                  >
                    <td className="px-4 py-3">
                      <p className="font-medium text-zinc-100">{protocol.title}</p>
                      <p className="mt-0.5 font-mono text-[11px] text-zinc-500">
                        {protocol.vertical}
                      </p>
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] tabular-nums text-zinc-300">
                      {protocol.min_fps}fps · {protocol.min_height}p · hands ≥{" "}
                      {Number(protocol.min_hand_visibility_pct).toFixed(1)}% · blur ≤{" "}
                      {Number(protocol.max_blur_fail_pct).toFixed(1)}%
                    </td>
                    <td className="max-w-xs px-4 py-3">
                      <div className="flex flex-wrap gap-1">
                        {protocol.allowed_verbs.map((verb) => (
                          <span
                            key={verb}
                            className="rounded border border-zinc-800 bg-zinc-950 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300"
                          >
                            {verb}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 font-mono text-[11px] ${
                          protocol.active
                            ? "border-emerald-900/80 bg-emerald-950/60 text-emerald-300"
                            : "border-zinc-700 bg-zinc-800/70 text-zinc-400"
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            protocol.active ? "bg-emerald-400" : "bg-zinc-500"
                          }`}
                        />
                        {protocol.active ? "Active" : "Inactive"}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        disabled={togglingId === protocol.id}
                        onClick={() => handleToggleProtocol(protocol)}
                        className="inline-flex items-center gap-1.5 rounded border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11px] font-medium text-zinc-200 transition-colors hover:bg-zinc-800 disabled:opacity-50"
                      >
                        <Power className="h-3 w-3" />
                        {protocol.active ? "Deactivate" : "Activate"}
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Payout Ledger Table */}
      <section className="overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900/60">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 px-5 py-3.5">
          <div>
            <h2 className="text-sm font-semibold text-zinc-100">
              Payout Ledger
            </h2>
            <p className="mt-0.5 text-xs text-zinc-400">
              Approved hours and USD owed per collector. Total owed:{" "}
              <span className="font-mono tabular-nums text-zinc-100">
                {formatUsd(totalOwedUsd)}
              </span>
            </p>
          </div>

          <button
            id="export-wise-csv-btn"
            type="button"
            disabled={payableRows.length === 0}
            onClick={handleExportWiseCsv}
            title={
              payableRows.length === 0
                ? "No collectors currently have approved payouts > $0.00"
                : `Export ${payableRows.length} payable row(s) as Wise CSV`
            }
            className="inline-flex items-center gap-1.5 rounded-md border border-zinc-200 bg-zinc-100 px-3 py-1.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            Export Wise CSV
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-zinc-800 bg-zinc-950/70 text-[10px] uppercase tracking-wider text-zinc-500">
                <th className="px-4 py-2.5 font-medium">Collector</th>
                <th className="px-4 py-2.5 font-medium">Email</th>
                <th className="px-4 py-2.5 text-right font-medium">Approved Clips</th>
                <th className="px-4 py-2.5 text-right font-medium">Approved Hours</th>
                <th className="px-4 py-2.5 text-right font-medium">Rate (USD/hr)</th>
                <th className="px-4 py-2.5 text-right font-medium">Total Owed (USD)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/70">
              {ledger.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="px-4 py-8 text-center text-xs text-zinc-500"
                  >
                    No collector profiles registered yet.
                  </td>
                </tr>
              ) : (
                ledger.map((row) => (
                  <tr
                    key={row.collectorId}
                    className="transition-colors hover:bg-zinc-900/90"
                  >
                    <td className="px-4 py-3 font-medium text-zinc-100">
                      {row.name}
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] text-zinc-400">
                      {row.email}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-zinc-300">
                      {row.approvedClips}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-zinc-300">
                      {formatHours(row.approvedSeconds)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-zinc-400">
                      {formatUsd(row.rate)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums text-emerald-400">
                      {formatUsd(row.owedUsd)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
