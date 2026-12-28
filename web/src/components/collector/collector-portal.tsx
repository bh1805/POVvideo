"use client";

import { useMemo, useRef, useState, type DragEvent } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileVideo,
  Play,
  Upload,
  X,
} from "lucide-react";
import { MarkdownView } from "@/components/markdown-view";
import { StatusBadge } from "@/components/status-badge";
import { VideoPreviewModal } from "@/components/video-preview-modal";
import { MAX_UPLOAD_BYTES, MAX_UPLOAD_LABEL } from "@/lib/constants";
import {
  formatBytes,
  formatDuration,
  formatHours,
  formatTimestamp,
  formatUsd,
  shortKey,
} from "@/lib/format";
import { createClient } from "@/lib/supabase/client";
import type { ClipRow, ProtocolRow } from "@/lib/types";

interface CollectorPortalProps {
  userId: string;
  ratePerAcceptedHourUsd: number;
  protocols: ProtocolRow[];
  initialClips: ClipRow[];
}

type UploadPhase = "idle" | "presigning" | "uploading" | "saving" | "done" | "error";

export function CollectorPortal({
  userId,
  ratePerAcceptedHourUsd,
  protocols,
  initialClips,
}: CollectorPortalProps) {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const activeXhrRef = useRef<XMLHttpRequest | null>(null);

  const [clips, setClips] = useState<ClipRow[]>(initialClips);
  const [selectedProtocolId, setSelectedProtocolId] = useState<string>(
    protocols[0]?.id ?? "",
  );
  const [expandedProtocolId, setExpandedProtocolId] = useState<string | null>(
    protocols[0]?.id ?? null,
  );
  const [dragActive, setDragActive] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploadPhase, setUploadPhase] = useState<UploadPhase>("idle");
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadBytes, setUploadBytes] = useState<{ loaded: number; total: number }>({
    loaded: 0,
    total: 0,
  });
  const [uploadMessage, setUploadMessage] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [previewClip, setPreviewClip] = useState<ClipRow | null>(null);

  const protocolMap = useMemo(() => {
    return new Map(protocols.map((p) => [p.id, p]));
  }, [protocols]);

  const metrics = useMemo(() => {
    const approvedClips = clips.filter((c) => c.status === "approved");
    const approvedSeconds = approvedClips.reduce(
      (sum, c) => sum + (c.duration_sec !== null ? Number(c.duration_sec) : 0),
      0,
    );
    const approvedHours = approvedSeconds / 3600;
    const accruedPayout = approvedHours * Number(ratePerAcceptedHourUsd);
    const failedCount = clips.filter(
      (c) => c.status === "pre_qa_failed" || c.status === "rejected",
    ).length;
    const inPipelineCount = clips.filter(
      (c) =>
        c.status !== "approved" &&
        c.status !== "pre_qa_failed" &&
        c.status !== "rejected",
    ).length;

    return {
      approvedSeconds,
      approvedHours,
      accruedPayout,
      approvedCount: approvedClips.length,
      failedCount,
      inPipelineCount,
    };
  }, [clips, ratePerAcceptedHourUsd]);

  const isBusy =
    uploadPhase === "presigning" ||
    uploadPhase === "uploading" ||
    uploadPhase === "saving";

  function selectCandidateFile(file: File | null) {
    setUploadError(null);
    setUploadMessage(null);
    setUploadProgress(0);
    setUploadBytes({ loaded: 0, total: 0 });
    setUploadPhase("idle");

    if (!file) {
      setSelectedFile(null);
      return;
    }

    const isMp4 =
      file.name.toLowerCase().endsWith(".mp4") || file.type === "video/mp4";
    if (!isMp4) {
      setSelectedFile(null);
      setUploadError("Only MP4 (.mp4) video files are supported.");
      return;
    }

    if (file.size > MAX_UPLOAD_BYTES) {
      setSelectedFile(null);
      setUploadError(
        `This file is ${formatBytes(file.size)}, which exceeds the ${MAX_UPLOAD_LABEL} upload limit on the Supabase Free plan. Trim or compress it under ${MAX_UPLOAD_LABEL} (or upgrade to Pro for larger uploads).`,
      );
      return;
    }

    setSelectedFile(file);
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    setDragActive(false);
    if (isBusy) return;
    const file = event.dataTransfer.files?.[0] ?? null;
    selectCandidateFile(file);
  }

  function cancelUpload() {
    if (activeXhrRef.current) {
      activeXhrRef.current.abort();
      activeXhrRef.current = null;
    }
    setUploadPhase("idle");
    setUploadProgress(0);
    setUploadBytes({ loaded: 0, total: 0 });
    setUploadMessage("Upload canceled.");
  }

  function uploadFileWithXhr(
    uploadUrl: string,
    file: File,
    contentType: string,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      activeXhrRef.current = xhr;

      xhr.open("PUT", uploadUrl, true);
      xhr.setRequestHeader("Content-Type", contentType);

      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && event.total > 0) {
          const pct = Math.min(100, Math.round((event.loaded / event.total) * 100));
          setUploadProgress(pct);
          setUploadBytes({ loaded: event.loaded, total: event.total });
        }
      };

      xhr.onload = () => {
        activeXhrRef.current = null;
        if (xhr.status >= 200 && xhr.status < 300) {
          setUploadProgress(100);
          setUploadBytes({ loaded: file.size, total: file.size });
          resolve();
        } else {
          reject(
            new Error(
              `Supabase Storage upload failed with HTTP ${xhr.status}. Check file size (max ${MAX_UPLOAD_LABEL} on Free plan) and bucket policies.`,
            ),
          );
        }
      };

      xhr.onerror = () => {
        activeXhrRef.current = null;
        reject(
          new Error(
            "Network error during direct upload to Supabase Storage.",
          ),
        );
      };

      xhr.onabort = () => {
        activeXhrRef.current = null;
        reject(new Error("Upload aborted"));
      };

      xhr.send(file);
    });
  }

  async function handleStartUpload() {
    if (!selectedFile) {
      setUploadError("Select an MP4 file before uploading.");
      return;
    }
    if (selectedFile.size > MAX_UPLOAD_BYTES) {
      setUploadError(
        `This file is ${formatBytes(selectedFile.size)}, which exceeds the ${MAX_UPLOAD_LABEL} upload limit on the Supabase Free plan. Trim or compress it under ${MAX_UPLOAD_LABEL} (or upgrade to Pro for larger uploads).`,
      );
      return;
    }
    if (!selectedProtocolId) {
      setUploadError("Select an active protocol before uploading.");
      return;
    }

    setUploadError(null);
    setUploadMessage(null);
    setUploadProgress(0);
    setUploadBytes({ loaded: 0, total: selectedFile.size });

    try {
      setUploadPhase("presigning");
      const contentType = selectedFile.type === "video/mp4" ? selectedFile.type : "video/mp4";
      const presignRes = await fetch("/api/uploads/presign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          protocol_id: selectedProtocolId,
          filename: selectedFile.name,
          contentType,
          size: selectedFile.size,
        }),
      });

      const presignBody = (await presignRes.json()) as {
        uploadUrl?: string;
        r2_raw_key?: string;
        contentType?: string;
        error?: string;
      };

      if (!presignRes.ok || !presignBody.uploadUrl || !presignBody.r2_raw_key) {
        throw new Error(
          presignBody.error ?? "Could not prepare Supabase Storage upload URL.",
        );
      }

      setUploadPhase("uploading");
      await uploadFileWithXhr(
        presignBody.uploadUrl,
        selectedFile,
        presignBody.contentType ?? contentType,
      );

      setUploadPhase("saving");
      const supabase = createClient();
      const { data: insertedClip, error: insertError } = await supabase
        .from("clips")
        .insert({
          protocol_id: selectedProtocolId,
          collector_id: userId,
          r2_raw_key: presignBody.r2_raw_key,
          status: "uploaded",
        })
        .select("*")
        .single();

      if (insertError || !insertedClip) {
        throw new Error(
          insertError?.message ??
            "File uploaded to Supabase Storage, but clip record insert failed.",
        );
      }

      setClips((prev) => [insertedClip, ...prev]);
      setSelectedFile(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
      setUploadPhase("done");
      setUploadMessage(`Uploaded and queued for Auto-QA (${shortKey(insertedClip.r2_raw_key)}).`);
      router.refresh();
    } catch (err) {
      if (err instanceof Error && err.message === "Upload aborted") {
        return;
      }
      setUploadPhase("error");
      setUploadError(err instanceof Error ? err.message : "Upload failed.");
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-zinc-100">
            Collector Portal
          </h1>
          <p className="mt-1 text-xs text-zinc-400">
            Upload raw POV recordings against active protocols and track QA status and payouts.
          </p>
        </div>
        <p className="font-mono text-xs text-zinc-400">
          Rate:{" "}
          <span className="tabular-nums text-zinc-200">
            {formatUsd(Number(ratePerAcceptedHourUsd))}/hr
          </span>{" "}
          accepted
        </p>
      </div>

      {/* Summary Cards */}
      <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-4">
          <p className="text-[11px] font-medium uppercase tracking-wider text-zinc-400">
            Total Approved Hours
          </p>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-zinc-100">
            {formatHours(metrics.approvedSeconds)}
            <span className="ml-1 text-xs font-normal text-zinc-500">hrs</span>
          </p>
          <p className="mt-1 font-mono text-[11px] text-zinc-500 tabular-nums">
            {metrics.approvedCount} approved clip{metrics.approvedCount === 1 ? "" : "s"}
          </p>
        </div>

        <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-4">
          <p className="text-[11px] font-medium uppercase tracking-wider text-zinc-400">
            Accrued Payout ($)
          </p>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-emerald-400">
            {formatUsd(metrics.accruedPayout)}
          </p>
          <p className="mt-1 font-mono text-[11px] text-zinc-500 tabular-nums">
            @ {formatUsd(Number(ratePerAcceptedHourUsd))}/accepted hr
          </p>
        </div>

        <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-4">
          <p className="text-[11px] font-medium uppercase tracking-wider text-zinc-400">
            In Pipeline
          </p>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-zinc-100">
            {metrics.inPipelineCount}
          </p>
          <p className="mt-1 font-mono text-[11px] text-zinc-500">
            Uploaded, QA, or annotation
          </p>
        </div>

        <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-4">
          <p className="text-[11px] font-medium uppercase tracking-wider text-zinc-400">
            Failed / Rejected
          </p>
          <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-red-400">
            {metrics.failedCount}
          </p>
          <p className="mt-1 font-mono text-[11px] text-zinc-500">
            Review rejection reasons below
          </p>
        </div>
      </section>

      {/* Main Split: Upload + Active Protocols */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Upload Card */}
        <section className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-5 lg:col-span-5">
          <h2 className="text-sm font-semibold text-zinc-100">Upload Raw MP4</h2>
          <p className="mt-0.5 text-xs text-zinc-400">
            Uploads directly to Supabase Storage (max {MAX_UPLOAD_LABEL} on Free plan) and registers the clip for Auto-QA.
          </p>

          <div className="mt-4 space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="collector-protocol"
                className="block text-xs font-medium text-zinc-300"
              >
                Protocol
              </label>
              <select
                id="collector-protocol"
                value={selectedProtocolId}
                disabled={isBusy || protocols.length === 0}
                onChange={(e) => setSelectedProtocolId(e.target.value)}
                className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 focus:border-zinc-500 focus:outline-none disabled:opacity-50"
              >
                {protocols.length === 0 ? (
                  <option value="">No active protocols available</option>
                ) : (
                  protocols.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title} ({p.vertical})
                    </option>
                  ))
                )}
              </select>
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                if (!isBusy) setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={handleDrop}
              onClick={() => {
                if (!isBusy) fileInputRef.current?.click();
              }}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if ((e.key === "Enter" || e.key === " ") && !isBusy) {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              className={`flex cursor-pointer flex-col items-center justify-center rounded-md border border-dashed px-4 py-8 text-center transition-colors ${
                dragActive
                  ? "border-zinc-300 bg-zinc-800/60"
                  : "border-zinc-700 bg-zinc-950/70 hover:border-zinc-500"
              } ${isBusy ? "cursor-not-allowed opacity-70" : ""}`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="video/mp4,.mp4"
                disabled={isBusy}
                onChange={(e) => selectCandidateFile(e.target.files?.[0] ?? null)}
                className="hidden"
              />
              {selectedFile ? (
                <>
                  <FileVideo className="h-7 w-7 text-zinc-200" />
                  <p className="mt-2 max-w-full truncate font-mono text-xs font-medium text-zinc-100">
                    {selectedFile.name}
                  </p>
                  <p className="mt-0.5 font-mono text-[11px] tabular-nums text-zinc-500">
                    {formatBytes(selectedFile.size)}
                  </p>
                </>
              ) : (
                <>
                  <Upload className="h-7 w-7 text-zinc-500" />
                  <p className="mt-2 text-xs font-medium text-zinc-200">
                    Drop an MP4 file here, or click to browse
                  </p>
                  <p className="mt-0.5 font-mono text-[11px] text-zinc-500">
                    Max {MAX_UPLOAD_LABEL} on Free plan · 1080p+, 30 FPS
                  </p>
                </>
              )}
            </div>

            {isBusy || uploadPhase === "done" ? (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between font-mono text-[11px]">
                  <span className="text-zinc-300">
                    {uploadPhase === "presigning"
                      ? "Requesting signed upload URL..."
                      : uploadPhase === "uploading"
                        ? "Uploading to Supabase Storage..."
                        : uploadPhase === "saving"
                          ? "Registering clip..."
                          : "Complete"}
                  </span>
                  <span className="tabular-nums text-zinc-100">
                    {uploadProgress}%
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-800">
                  <div
                    className={`h-full transition-all duration-150 ${
                      uploadPhase === "done" ? "bg-emerald-500" : "bg-zinc-200"
                    }`}
                    style={{ width: `${uploadProgress}%` }}
                  />
                </div>
                {uploadBytes.total > 0 ? (
                  <p className="font-mono text-[11px] tabular-nums text-zinc-500">
                    {formatBytes(uploadBytes.loaded)} / {formatBytes(uploadBytes.total)}
                  </p>
                ) : null}
              </div>
            ) : null}

            {uploadError ? (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-md border border-red-900/70 bg-red-950/50 px-3 py-2 text-xs text-red-300"
              >
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{uploadError}</span>
              </div>
            ) : null}

            {uploadMessage ? (
              <div className="flex items-start gap-2 rounded-md border border-emerald-900/70 bg-emerald-950/40 px-3 py-2 text-xs text-emerald-300">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{uploadMessage}</span>
              </div>
            ) : null}

            <div className="flex items-center gap-2">
              <button
                id="upload-clip-btn"
                type="button"
                disabled={isBusy || !selectedFile || !selectedProtocolId}
                onClick={handleStartUpload}
                className="flex flex-1 items-center justify-center gap-2 rounded-md border border-zinc-200 bg-zinc-100 px-3 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Upload className="h-3.5 w-3.5" />
                {isBusy ? "Uploading..." : "Upload Clip"}
              </button>

              {uploadPhase === "uploading" ? (
                <button
                  type="button"
                  onClick={cancelUpload}
                  className="inline-flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-300 hover:bg-zinc-800"
                >
                  <X className="h-3.5 w-3.5" />
                  Cancel
                </button>
              ) : null}
            </div>
          </div>
        </section>

        {/* Active Protocols */}
        <section className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-5 lg:col-span-7">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-zinc-100">
                Active Protocols
              </h2>
              <p className="mt-0.5 text-xs text-zinc-400">
                Expand a protocol to review framing rules and Auto-QA thresholds.
              </p>
            </div>
            <span className="font-mono text-[11px] tabular-nums text-zinc-500">
              {protocols.length} active
            </span>
          </div>

          <div className="mt-4 divide-y divide-zinc-800 rounded-md border border-zinc-800 bg-zinc-950/60">
            {protocols.length === 0 ? (
              <p className="px-4 py-8 text-center text-xs text-zinc-500">
                No active protocols are currently published.
              </p>
            ) : (
              protocols.map((protocol) => {
                const expanded = expandedProtocolId === protocol.id;
                return (
                  <div key={protocol.id}>
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedProtocolId(expanded ? null : protocol.id)
                      }
                      className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-zinc-900/60"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        {expanded ? (
                          <ChevronDown className="h-4 w-4 shrink-0 text-zinc-400" />
                        ) : (
                          <ChevronRight className="h-4 w-4 shrink-0 text-zinc-500" />
                        )}
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold text-zinc-100">
                            {protocol.title}
                          </p>
                          <p className="mt-0.5 font-mono text-[11px] text-zinc-500">
                            vertical: {protocol.vertical}
                          </p>
                        </div>
                      </div>
                      <div className="hidden shrink-0 items-center gap-2 font-mono text-[11px] tabular-nums text-zinc-400 sm:flex">
                        <span>{protocol.min_height}p</span>
                        <span className="text-zinc-700">|</span>
                        <span>{protocol.min_fps} fps</span>
                        <span className="text-zinc-700">|</span>
                        <span>
                          hands ≥ {Number(protocol.min_hand_visibility_pct).toFixed(0)}%
                        </span>
                      </div>
                    </button>

                    {expanded ? (
                      <div className="border-t border-zinc-800/80 bg-zinc-950 px-4 py-4">
                        <div className="mb-3 flex flex-wrap gap-2 font-mono text-[11px] tabular-nums">
                          <span className="rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-zinc-300">
                            min_fps: {protocol.min_fps}
                          </span>
                          <span className="rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-zinc-300">
                            min_height: {protocol.min_height}px
                          </span>
                          <span className="rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-zinc-300">
                            min_hand_vis: {Number(protocol.min_hand_visibility_pct).toFixed(1)}%
                          </span>
                          <span className="rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-zinc-300">
                            max_blur_fail: {Number(protocol.max_blur_fail_pct).toFixed(1)}%
                          </span>
                        </div>

                        <MarkdownView content={protocol.instructions_md} />

                        <div className="mt-3 border-t border-zinc-800/80 pt-3">
                          <p className="mb-1.5 text-[10px] font-medium uppercase tracking-wider text-zinc-500">
                            Allowed Verbs
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {protocol.allowed_verbs.map((verb) => (
                              <span
                                key={verb}
                                className="rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 font-mono text-[11px] text-zinc-300"
                              >
                                {verb}
                              </span>
                            ))}
                          </div>
                        </div>
                      </div>
                    ) : null}
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>

      {/* Clip Status Table */}
      <section className="overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900/60">
        <div className="flex items-center justify-between border-b border-zinc-800 px-5 py-3.5">
          <div>
            <h2 className="text-sm font-semibold text-zinc-100">
              Submitted Clips
            </h2>
            <p className="mt-0.5 text-xs text-zinc-400">
              Live status and Auto-QA feedback for your uploads.
            </p>
          </div>
          <span className="font-mono text-xs tabular-nums text-zinc-500">
            {clips.length} total
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[780px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-zinc-800 bg-zinc-950/70 text-[10px] uppercase tracking-wider text-zinc-500">
                <th className="px-4 py-2.5 font-medium">File / Storage Key</th>
                <th className="px-4 py-2.5 font-medium">Protocol</th>
                <th className="px-4 py-2.5 font-medium">Duration</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-4 py-2.5 font-medium">Rejection Reason</th>
                <th className="px-4 py-2.5 font-medium">Submitted</th>
                <th className="px-4 py-2.5 text-right font-medium">Preview</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/70">
              {clips.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    className="px-4 py-10 text-center text-xs text-zinc-500"
                  >
                    No clips submitted yet. Upload your first MP4 above.
                  </td>
                </tr>
              ) : (
                clips.map((clip) => {
                  const protocol = clip.protocol_id
                    ? protocolMap.get(clip.protocol_id)
                    : undefined;
                  const showRejection =
                    (clip.status === "pre_qa_failed" || clip.status === "rejected") &&
                    clip.rejection_reason;

                  return (
                    <tr
                      key={clip.id}
                      className="transition-colors hover:bg-zinc-900/90"
                    >
                      <td className="px-4 py-3">
                        <span
                          title={clip.r2_raw_key}
                          className="font-mono text-[11px] text-zinc-200"
                        >
                          {shortKey(clip.r2_raw_key)}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-zinc-300">
                        {protocol?.title ?? "—"}
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums text-zinc-300">
                        {formatDuration(clip.duration_sec)}
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge status={clip.status} />
                      </td>
                      <td className="max-w-xs px-4 py-3 font-mono text-[11px] text-red-300">
                        {showRejection ? (
                          <span>{clip.rejection_reason}</span>
                        ) : (
                          <span className="text-zinc-600">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] tabular-nums text-zinc-500">
                        {formatTimestamp(clip.created_at)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => setPreviewClip(clip)}
                          className="inline-flex items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] font-medium text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-zinc-100"
                        >
                          <Play className="h-3 w-3" />
                          Play
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      <VideoPreviewModal
        mediaKey={previewClip ? (previewClip.r2_proxy_key ?? previewClip.r2_raw_key) : null}
        title={previewClip ? shortKey(previewClip.r2_raw_key) : ""}
        onClose={() => setPreviewClip(null)}
      />
    </div>
  );
}
