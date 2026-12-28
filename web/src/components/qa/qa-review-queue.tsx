"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Pause,
  Play,
  RotateCcw,
} from "lucide-react";
import { SegmentTimeline } from "@/components/annotator/segment-timeline";
import { formatDuration, formatTimecodeMs, shortKey } from "@/lib/format";
import { createClient } from "@/lib/supabase/client";
import type {
  AnnotationOutcome,
  AnnotationRow,
  ClipRow,
  ProfileRow,
  ProtocolRow,
} from "@/lib/types";

interface QaReviewQueueProps {
  userId: string;
  initialClips: ClipRow[];
  protocols: ProtocolRow[];
  profiles: ProfileRow[];
  initialAnnotations: AnnotationRow[];
}

const OUTCOME_PILL_CLASS: Record<AnnotationOutcome, string> = {
  success: "border-emerald-500/60 bg-emerald-950/90 text-emerald-200",
  failure: "border-red-500/60 bg-red-950/90 text-red-200",
  recovery: "border-amber-500/60 bg-amber-950/90 text-amber-200",
};

const OUTCOME_BADGE_CLASS: Record<AnnotationOutcome, string> = {
  success: "border-emerald-900/80 bg-emerald-950/60 text-emerald-300",
  failure: "border-red-900/80 bg-red-950/60 text-red-300",
  recovery: "border-amber-900/80 bg-amber-950/60 text-amber-300",
};

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return target.isContentEditable;
}

function displayPerson(profile: ProfileRow | undefined): string {
  if (!profile) return "—";
  return profile.full_name?.trim() || profile.email;
}

export function QaReviewQueue({
  userId,
  initialClips,
  protocols,
  profiles,
  initialAnnotations,
}: QaReviewQueueProps) {
  const router = useRouter();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const rafRef = useRef<number | null>(null);

  const [clips, setClips] = useState<ClipRow[]>(initialClips);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(
    initialClips[0]?.id ?? null,
  );
  const [rejectionNote, setRejectionNote] = useState("");
  const [actionBusy, setActionBusy] = useState<"approve" | "send_back" | null>(
    null,
  );
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  const [signedUrl, setSignedUrl] = useState<string | null>(null);
  const [mediaLoading, setMediaLoading] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [videoDuration, setVideoDuration] = useState(0);

  const protocolMap = useMemo(
    () => new Map(protocols.map((p) => [p.id, p])),
    [protocols],
  );
  const profileMap = useMemo(
    () => new Map(profiles.map((p) => [p.id, p])),
    [profiles],
  );

  const annotationsByClip = useMemo(() => {
    const grouped = new Map<string, AnnotationRow[]>();
    for (const ann of initialAnnotations) {
      const list = grouped.get(ann.clip_id) ?? [];
      list.push(ann);
      grouped.set(ann.clip_id, list);
    }
    for (const [clipId, list] of grouped.entries()) {
      list.sort(
        (a, b) =>
          Number(a.start_sec) - Number(b.start_sec) ||
          Number(a.end_sec) - Number(b.end_sec),
      );
      grouped.set(clipId, list);
    }
    return grouped;
  }, [initialAnnotations]);

  const selectedClip = useMemo(
    () => clips.find((c) => c.id === selectedClipId) ?? null,
    [clips, selectedClipId],
  );

  const selectedAnnotations = useMemo(
    () => (selectedClip ? (annotationsByClip.get(selectedClip.id) ?? []) : []),
    [annotationsByClip, selectedClip],
  );

  const activeSegments = useMemo(
    () =>
      selectedAnnotations.filter(
        (ann) =>
          currentTime >= Number(ann.start_sec) &&
          currentTime <= Number(ann.end_sec),
      ),
    [currentTime, selectedAnnotations],
  );

  const mediaKey = selectedClip
    ? (selectedClip.r2_proxy_key ?? selectedClip.r2_raw_key)
    : null;
  const fps =
    selectedClip?.fps && Number(selectedClip.fps) > 0
      ? Number(selectedClip.fps)
      : 30;
  const effectiveDuration =
    videoDuration > 0
      ? videoDuration
      : selectedClip?.duration_sec
        ? Number(selectedClip.duration_sec)
        : 0;
  const currentFrame = Math.floor(currentTime * fps + 1e-6);

  // Load signed playback URL when active clip changes
  useEffect(() => {
    setCurrentTime(0);
    setVideoDuration(
      selectedClip?.duration_sec ? Number(selectedClip.duration_sec) : 0,
    );
    setIsPlaying(false);
    setRejectionNote("");

    if (!mediaKey) {
      setSignedUrl(null);
      setMediaError(null);
      setMediaLoading(false);
      return;
    }

    const controller = new AbortController();
    let mounted = true;

    async function loadUrl() {
      setMediaLoading(true);
      setMediaError(null);
      setSignedUrl(null);
      try {
        const res = await fetch(
          `/api/media/sign?key=${encodeURIComponent(mediaKey ?? "")}`,
          { signal: controller.signal },
        );
        const body = (await res.json()) as { url?: string; error?: string };
        if (!res.ok || !body.url) {
          throw new Error(body.error ?? "Failed to sign media URL.");
        }
        if (mounted) {
          setSignedUrl(body.url);
        }
      } catch (err) {
        if (!mounted || (err instanceof Error && err.name === "AbortError")) {
          return;
        }
        setMediaError(
          err instanceof Error ? err.message : "Unable to load clip.",
        );
      } finally {
        if (mounted) {
          setMediaLoading(false);
        }
      }
    }

    void loadUrl();
    return () => {
      mounted = false;
      controller.abort();
    };
  }, [mediaKey, selectedClip?.duration_sec]);

  // Smooth RAF overlay sync while playing
  useEffect(() => {
    if (!isPlaying) {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      return;
    }

    function tick() {
      const video = videoRef.current;
      if (video) {
        setCurrentTime(video.currentTime);
      }
      rafRef.current = requestAnimationFrame(tick);
    }

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [isPlaying]);

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused || video.ended) {
      void video.play().catch(() => {
        setIsPlaying(false);
      });
    } else {
      video.pause();
    }
  }, []);

  const seekTo = useCallback(
    (seconds: number) => {
      const video = videoRef.current;
      const maxDur =
        video && Number.isFinite(video.duration) && video.duration > 0
          ? video.duration
          : effectiveDuration;
      const clamped =
        maxDur > 0
          ? Math.min(maxDur, Math.max(0, seconds))
          : Math.max(0, seconds);
      if (video) {
        video.currentTime = clamped;
      }
      setCurrentTime(clamped);
    },
    [effectiveDuration],
  );

  // Space shortcut for fast QA scrubbing (ignored inside form controls)
  useEffect(() => {
    if (!selectedClip) return;
    function onKeyDown(event: KeyboardEvent) {
      if (isEditableTarget(event.target)) return;
      if (event.altKey || event.metaKey || event.ctrlKey) return;
      if (event.code === "Space" || event.key === " ") {
        event.preventDefault();
        togglePlay();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedClip, togglePlay]);

  function advanceAfterReview(reviewedId: string) {
    const remaining = clips.filter((c) => c.id !== reviewedId);
    setClips(remaining);
    setSelectedClipId(remaining[0]?.id ?? null);
    setRejectionNote("");
    router.refresh();
  }

  async function handleApprove() {
    if (!selectedClip || actionBusy) return;
    setFeedback(null);
    setActionBusy("approve");
    try {
      const supabase = createClient();
      const { error } = await supabase
        .from("clips")
        .update({
          status: "approved",
          reviewed_by_id: userId,
          rejection_reason: null,
        })
        .eq("id", selectedClip.id);

      if (error) {
        throw new Error(error.message);
      }

      const keyLabel = shortKey(selectedClip.r2_raw_key);
      advanceAfterReview(selectedClip.id);
      setFeedback({
        type: "success",
        message: `Approved ${keyLabel}.`,
      });
    } catch (err) {
      setFeedback({
        type: "error",
        message: err instanceof Error ? err.message : "Failed to approve clip.",
      });
    } finally {
      setActionBusy(null);
    }
  }

  async function handleSendBack() {
    if (!selectedClip || actionBusy) return;
    setFeedback(null);

    const trimmedNote = rejectionNote.trim();
    if (!trimmedNote) {
      setFeedback({
        type: "error",
        message: "A rejection note is required to send a clip back to the annotator.",
      });
      return;
    }

    setActionBusy("send_back");
    try {
      const supabase = createClient();
      const { error } = await supabase
        .from("clips")
        .update({
          status: "in_annotation",
          reviewed_by_id: userId,
          rejection_reason: trimmedNote,
        })
        .eq("id", selectedClip.id);

      if (error) {
        throw new Error(error.message);
      }

      const keyLabel = shortKey(selectedClip.r2_raw_key);
      advanceAfterReview(selectedClip.id);
      setFeedback({
        type: "success",
        message: `Sent ${keyLabel} back to annotator.`,
      });
    } catch (err) {
      setFeedback({
        type: "error",
        message:
          err instanceof Error
            ? err.message
            : "Failed to send clip back to annotator.",
      });
    } finally {
      setActionBusy(null);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-zinc-100">
            QA Review Queue
          </h1>
          <p className="mt-1 text-xs text-zinc-400">
            Audit annotated clips with synced segment overlays and approve or return for revision.
          </p>
        </div>
        <span className="font-mono text-xs tabular-nums text-zinc-400">
          {clips.length} awaiting review
        </span>
      </div>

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

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left Sidebar: Queue */}
        <aside className="overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900/60 lg:col-span-3 lg:self-start">
          <div className="flex items-center justify-between border-b border-zinc-800 px-3.5 py-2.5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
              in_qa Queue
            </h2>
            <span className="font-mono text-[11px] tabular-nums text-zinc-500">
              {clips.length}
            </span>
          </div>

          <div className="max-h-[70vh] divide-y divide-zinc-800/70 overflow-y-auto">
            {clips.length === 0 ? (
              <p className="px-4 py-10 text-center text-xs text-zinc-500">
                No clips are currently in QA.
              </p>
            ) : (
              clips.map((clip) => {
                const isSelected = clip.id === selectedClipId;
                const proto = clip.protocol_id
                  ? protocolMap.get(clip.protocol_id)
                  : undefined;
                const collector = clip.collector_id
                  ? profileMap.get(clip.collector_id)
                  : undefined;
                const annotator = clip.assigned_annotator_id
                  ? profileMap.get(clip.assigned_annotator_id)
                  : undefined;
                const segCount = (annotationsByClip.get(clip.id) ?? []).length;

                return (
                  <button
                    key={clip.id}
                    type="button"
                    onClick={() => {
                      setFeedback(null);
                      setSelectedClipId(clip.id);
                    }}
                    className={`w-full space-y-1.5 px-3.5 py-3 text-left transition-colors ${
                      isSelected
                        ? "bg-zinc-800/80 text-zinc-100"
                        : "text-zinc-300 hover:bg-zinc-900"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-semibold text-zinc-100">
                        {proto?.title ?? "Unassigned Protocol"}
                      </span>
                      <span className="shrink-0 rounded border border-zinc-700 bg-zinc-950 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-zinc-300">
                        {segCount} seg
                      </span>
                    </div>
                    <p className="truncate font-mono text-[10px] text-zinc-500">
                      {shortKey(clip.r2_raw_key)}
                    </p>
                    <div className="grid grid-cols-1 gap-0.5 text-[11px] text-zinc-400">
                      <p className="truncate">
                        <span className="text-zinc-500">Col:</span>{" "}
                        {displayPerson(collector)}
                      </p>
                      <p className="truncate">
                        <span className="text-zinc-500">Ann:</span>{" "}
                        {displayPerson(annotator)}
                      </p>
                    </div>
                    <p className="font-mono text-[10px] tabular-nums text-zinc-500">
                      Duration: {formatDuration(clip.duration_sec)}
                    </p>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Center: Video Player + Live Subtitle Overlay + Actions */}
        <section className="space-y-4 lg:col-span-6">
          {!selectedClip ? (
            <div className="flex min-h-[360px] items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900/60 p-8 text-center">
              <div>
                <p className="text-sm font-medium text-zinc-200">
                  Review queue is clear
                </p>
                <p className="mt-1 text-xs text-zinc-500">
                  Clips submitted by annotators will appear here automatically.
                </p>
              </div>
            </div>
          ) : (
            <>
              <div className="overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900/60">
                <div className="relative flex aspect-video items-center justify-center bg-black">
                  {mediaLoading ? (
                    <div className="flex items-center gap-2 text-xs text-zinc-400">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Signing playback URL...
                    </div>
                  ) : mediaError ? (
                    <div className="flex items-center gap-2 rounded-md border border-red-900/70 bg-red-950/50 px-3 py-2 text-xs text-red-300">
                      <AlertCircle className="h-4 w-4 shrink-0" />
                      <span>{mediaError}</span>
                    </div>
                  ) : signedUrl ? (
                    <video
                      ref={videoRef}
                      src={signedUrl}
                      controls
                      playsInline
                      preload="auto"
                      onPlay={() => setIsPlaying(true)}
                      onPause={() => setIsPlaying(false)}
                      onEnded={() => setIsPlaying(false)}
                      onTimeUpdate={(e) =>
                        setCurrentTime(e.currentTarget.currentTime)
                      }
                      onSeeked={(e) =>
                        setCurrentTime(e.currentTarget.currentTime)
                      }
                      onLoadedMetadata={(e) => {
                        if (Number.isFinite(e.currentTarget.duration)) {
                          setVideoDuration(e.currentTarget.duration);
                        }
                      }}
                      className="h-full w-full object-contain"
                    />
                  ) : null}

                  {/* Live Synced Subtitle Overlay */}
                  {activeSegments.length > 0 ? (
                    <div className="pointer-events-none absolute inset-x-3 bottom-12 z-20 flex flex-col items-center gap-1.5">
                      {activeSegments.map((seg) => (
                        <div
                          key={seg.id}
                          className={`flex max-w-full flex-wrap items-center justify-center gap-2 rounded-md border px-3 py-1.5 text-xs shadow-lg backdrop-blur-sm ${OUTCOME_PILL_CLASS[seg.outcome]}`}
                        >
                          <span className="rounded bg-black/40 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wide">
                            {seg.action_verb}
                          </span>
                          <span className="font-medium text-white">
                            {seg.subtask_label}
                          </span>
                          <span className="font-mono text-[10px] opacity-85">
                            {seg.hand_used}
                          </span>
                          <span className="font-mono text-[10px] uppercase opacity-90">
                            [{seg.outcome}]
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800 bg-zinc-950/80 px-4 py-2">
                  <button
                    type="button"
                    onClick={togglePlay}
                    className="inline-flex items-center gap-1.5 rounded border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
                  >
                    {isPlaying ? (
                      <>
                        <Pause className="h-3 w-3" />
                        Pause
                      </>
                    ) : (
                      <>
                        <Play className="h-3 w-3" />
                        Play
                      </>
                    )}
                  </button>
                  <div className="flex items-center gap-3 font-mono text-xs tabular-nums text-zinc-300">
                    <span>
                      {formatTimecodeMs(currentTime)}
                      <span className="text-zinc-600">
                        {" "}
                        / {formatTimecodeMs(effectiveDuration)}
                      </span>
                    </span>
                    <span className="text-[11px] text-zinc-500">
                      F{currentFrame}
                    </span>
                  </div>
                </div>

                <div className="border-t border-zinc-800 bg-zinc-950/60 p-3.5">
                  <SegmentTimeline
                    durationSec={effectiveDuration}
                    currentTime={currentTime}
                    annotations={selectedAnnotations}
                    activeSegmentId={activeSegments[0]?.id ?? null}
                    onSeek={seekTo}
                  />
                </div>
              </div>

              {/* Action Bar */}
              <div className="space-y-3 rounded-lg border border-zinc-800 bg-zinc-900/60 p-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="qa-rejection-note"
                    className="block text-xs font-medium text-zinc-300"
                  >
                    Rejection Note{" "}
                    <span className="font-normal text-zinc-500">
                      (required to send back)
                    </span>
                  </label>
                  <textarea
                    id="qa-rejection-note"
                    rows={2}
                    value={rejectionNote}
                    onChange={(e) => setRejectionNote(e.target.value)}
                    placeholder="Specify missing segments, wrong verb, or timestamp drift..."
                    className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-zinc-500 focus:outline-none"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2.5">
                  <button
                    id="qa-send-back-btn"
                    type="button"
                    disabled={actionBusy !== null}
                    onClick={handleSendBack}
                    className="inline-flex items-center gap-1.5 rounded-md border border-amber-800/80 bg-amber-950/60 px-3.5 py-2 text-xs font-semibold text-amber-200 transition-colors hover:bg-amber-900/60 disabled:opacity-50"
                  >
                    {actionBusy === "send_back" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <RotateCcw className="h-3.5 w-3.5" />
                    )}
                    Send Back to Annotator
                  </button>

                  <button
                    id="qa-approve-btn"
                    type="button"
                    disabled={actionBusy !== null}
                    onClick={handleApprove}
                    className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/70 bg-emerald-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-500 disabled:opacity-50"
                  >
                    {actionBusy === "approve" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="h-3.5 w-3.5" />
                    )}
                    Approve Clip
                  </button>
                </div>
              </div>
            </>
          )}
        </section>

        {/* Right Panel: Clickable Segment List */}
        <aside className="overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900/60 lg:col-span-3 lg:self-start">
          <div className="flex items-center justify-between border-b border-zinc-800 px-3.5 py-2.5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
              Segments
            </h2>
            <span className="font-mono text-[11px] tabular-nums text-zinc-500">
              {selectedAnnotations.length}
            </span>
          </div>

          <div className="max-h-[70vh] divide-y divide-zinc-800/70 overflow-y-auto">
            {selectedAnnotations.length === 0 ? (
              <p className="px-4 py-10 text-center text-xs text-zinc-500">
                {selectedClip
                  ? "No segments logged on this clip."
                  : "Select a clip from the queue."}
              </p>
            ) : (
              selectedAnnotations.map((seg) => {
                const isActive = activeSegments.some((s) => s.id === seg.id);
                return (
                  <button
                    key={seg.id}
                    type="button"
                    onClick={() => seekTo(Number(seg.start_sec))}
                    className={`w-full space-y-1.5 px-3.5 py-3 text-left transition-colors ${
                      isActive
                        ? "bg-zinc-800/80"
                        : "hover:bg-zinc-900"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="font-mono text-[10px] tabular-nums text-zinc-300">
                        {formatTimecodeMs(Number(seg.start_sec))} –{" "}
                        {formatTimecodeMs(Number(seg.end_sec))}
                      </span>
                      <span
                        className={`rounded border px-1.5 py-0.5 font-mono text-[9px] uppercase ${OUTCOME_BADGE_CLASS[seg.outcome]}`}
                      >
                        {seg.outcome}
                      </span>
                    </div>
                    <p className="text-xs font-medium text-zinc-100">
                      {seg.subtask_label}
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-zinc-400">
                      <span className="rounded border border-zinc-700 bg-zinc-950 px-1 py-0.5 text-zinc-200">
                        {seg.action_verb}
                      </span>
                      <span>{seg.target_object}</span>
                      <span className="text-zinc-600">·</span>
                      <span>{seg.hand_used}</span>
                    </div>
                    {seg.notes ? (
                      <p className="text-[11px] leading-snug text-zinc-500">
                        {seg.notes}
                      </p>
                    ) : null}
                  </button>
                );
              })
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
