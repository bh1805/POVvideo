"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Crosshair,
  Loader2,
  Pause,
  Play,
  Plus,
  Send,
  Trash2,
} from "lucide-react";
import { SegmentTimeline } from "@/components/annotator/segment-timeline";
import { formatTimecodeMs, shortKey } from "@/lib/format";
import { createClient } from "@/lib/supabase/client";
import type {
  AnnotationOutcome,
  AnnotationRow,
  ClipRow,
  HandUsed,
  ProtocolRow,
} from "@/lib/types";

interface AnnotatorWorkspaceProps {
  userId: string;
  initialClip: ClipRow | null;
  initialProtocol: ProtocolRow | null;
  initialAnnotations: AnnotationRow[];
}

const OUTCOME_BADGE_CLASS: Record<AnnotationOutcome, string> = {
  success: "border-emerald-900/80 bg-emerald-950/60 text-emerald-300",
  failure: "border-red-900/80 bg-red-950/60 text-red-300",
  recovery: "border-amber-900/80 bg-amber-950/60 text-amber-300",
};

function sortAnnotations(list: AnnotationRow[]): AnnotationRow[] {
  return [...list].sort(
    (a, b) =>
      Number(a.start_sec) - Number(b.start_sec) ||
      Number(a.end_sec) - Number(b.end_sec),
  );
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return target.isContentEditable;
}

export function AnnotatorWorkspace({
  userId,
  initialClip,
  initialProtocol,
  initialAnnotations,
}: AnnotatorWorkspaceProps) {
  const router = useRouter();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const saveRef = useRef<() => Promise<void>>(async () => {});

  const [activeClip, setActiveClip] = useState<ClipRow | null>(initialClip);
  const [protocol, setProtocol] = useState<ProtocolRow | null>(initialProtocol);
  const [annotations, setAnnotations] = useState<AnnotationRow[]>(
    sortAnnotations(initialAnnotations),
  );

  const [signedUrl, setSignedUrl] = useState<string | null>(null);
  const [mediaLoading, setMediaLoading] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [videoDuration, setVideoDuration] = useState(
    initialClip?.duration_sec ? Number(initialClip.duration_sec) : 0,
  );

  const [claiming, setClaiming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  const allowedVerbs = useMemo(
    () => protocol?.allowed_verbs ?? [],
    [protocol],
  );

  const [startInput, setStartInput] = useState("0.000");
  const [endInput, setEndInput] = useState("");
  const [subtaskLabel, setSubtaskLabel] = useState("");
  const [actionVerb, setActionVerb] = useState(
    initialProtocol?.allowed_verbs?.[0] ?? "",
  );
  const [targetObject, setTargetObject] = useState("");
  const [handUsed, setHandUsed] = useState<HandUsed>("both");
  const [outcome, setOutcome] = useState<AnnotationOutcome>("success");
  const [notes, setNotes] = useState("");

  const hasKnownFps =
    activeClip !== null &&
    activeClip.fps !== null &&
    Number(activeClip.fps) > 0;
  const fps = hasKnownFps ? Number(activeClip.fps) : 30;
  const effectiveDuration =
    videoDuration > 0
      ? videoDuration
      : activeClip?.duration_sec
        ? Number(activeClip.duration_sec)
        : 0;
  const currentFrame = Math.floor(currentTime * fps + 1e-6);
  const totalFrames = effectiveDuration > 0 ? Math.round(effectiveDuration * fps) : 0;

  const mediaKey = activeClip
    ? (activeClip.r2_proxy_key ?? activeClip.r2_raw_key)
    : null;

  useEffect(() => {
    if (allowedVerbs.length > 0 && !allowedVerbs.includes(actionVerb)) {
      setActionVerb(allowedVerbs[0]);
    }
  }, [allowedVerbs, actionVerb]);

  // Fetch signed playback URL for proxy (fallback to raw)
  useEffect(() => {
    if (!mediaKey) {
      setSignedUrl(null);
      setMediaError(null);
      setMediaLoading(false);
      return;
    }

    const controller = new AbortController();
    let mounted = true;

    async function loadMedia() {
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
          throw new Error(body.error ?? "Failed to sign playback URL.");
        }
        if (mounted) {
          setSignedUrl(body.url);
        }
      } catch (err) {
        if (!mounted || (err instanceof Error && err.name === "AbortError")) {
          return;
        }
        setMediaError(
          err instanceof Error ? err.message : "Could not load video.",
        );
      } finally {
        if (mounted) {
          setMediaLoading(false);
        }
      }
    }

    void loadMedia();
    return () => {
      mounted = false;
      controller.abort();
    };
  }, [mediaKey]);

  // Smooth RAF playhead synchronization while playing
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

  const stepBy = useCallback(
    (deltaSec: number) => {
      const video = videoRef.current;
      const base = video ? video.currentTime : currentTime;
      seekTo(base + deltaSec);
    },
    [currentTime, seekTo],
  );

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

  const handleSaveSegment = useCallback(async () => {
    if (!activeClip || saving) return;
    setFeedback(null);

    const startSec = Number.parseFloat(startInput);
    const endSec = Number.parseFloat(endInput);

    if (!Number.isFinite(startSec) || startSec < 0) {
      setFeedback({
        type: "error",
        message: "start_sec must be a non-negative number.",
      });
      return;
    }
    if (!Number.isFinite(endSec) || endSec <= startSec) {
      setFeedback({
        type: "error",
        message: "end_sec must be greater than start_sec.",
      });
      return;
    }
    if (!subtaskLabel.trim()) {
      setFeedback({ type: "error", message: "subtask_label is required." });
      return;
    }
    if (!actionVerb.trim()) {
      setFeedback({ type: "error", message: "action_verb is required." });
      return;
    }
    if (!targetObject.trim()) {
      setFeedback({ type: "error", message: "target_object is required." });
      return;
    }

    setSaving(true);
    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from("annotations")
        .insert({
          clip_id: activeClip.id,
          annotator_id: userId,
          start_sec: Number(startSec.toFixed(3)),
          end_sec: Number(endSec.toFixed(3)),
          subtask_label: subtaskLabel.trim(),
          action_verb: actionVerb.trim(),
          target_object: targetObject.trim(),
          hand_used: handUsed,
          outcome,
          notes: notes.trim() || null,
        })
        .select("*")
        .single();

      if (error || !data) {
        throw new Error(error?.message ?? "Failed to save annotation.");
      }

      setAnnotations((prev) => sortAnnotations([...prev, data]));
      setStartInput(Number(endSec).toFixed(3));
      setEndInput("");
      setSubtaskLabel("");
      setNotes("");
      setFeedback({
        type: "success",
        message: `Saved "${data.action_verb}" segment (${formatTimecodeMs(Number(data.start_sec))} – ${formatTimecodeMs(Number(data.end_sec))}).`,
      });
    } catch (err) {
      setFeedback({
        type: "error",
        message: err instanceof Error ? err.message : "Failed to save segment.",
      });
    } finally {
      setSaving(false);
    }
  }, [
    actionVerb,
    activeClip,
    endInput,
    handUsed,
    notes,
    outcome,
    saving,
    startInput,
    subtaskLabel,
    targetObject,
    userId,
  ]);

  useEffect(() => {
    saveRef.current = handleSaveSegment;
  }, [handleSaveSegment]);

  // Global keyboard shortcuts (ignores typing inside inputs/textareas/selects except Ctrl/Cmd+Enter)
  useEffect(() => {
    if (!activeClip) return;

    function onKeyDown(event: KeyboardEvent) {
      const isCtrlEnter =
        (event.metaKey || event.ctrlKey) && event.key === "Enter";
      if (isCtrlEnter) {
        event.preventDefault();
        void saveRef.current();
        return;
      }

      if (isEditableTarget(event.target)) {
        return;
      }

      if (event.altKey || event.metaKey || event.ctrlKey) {
        return;
      }

      if (event.code === "Space" || event.key === " ") {
        event.preventDefault();
        togglePlay();
        return;
      }

      if (event.key === "ArrowLeft") {
        event.preventDefault();
        stepBy(event.shiftKey ? -1.0 : -1 / fps);
        return;
      }

      if (event.key === "ArrowRight") {
        event.preventDefault();
        stepBy(event.shiftKey ? 1.0 : 1 / fps);
        return;
      }

      const lower = event.key.toLowerCase();
      if (lower === "i") {
        event.preventDefault();
        const t = videoRef.current ? videoRef.current.currentTime : currentTime;
        setStartInput(t.toFixed(3));
        return;
      }

      if (lower === "o") {
        event.preventDefault();
        const t = videoRef.current ? videoRef.current.currentTime : currentTime;
        setEndInput(t.toFixed(3));
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeClip, currentTime, fps, stepBy, togglePlay]);

  async function handleClaimNextClip() {
    setFeedback(null);
    setClaiming(true);
    try {
      const supabase = createClient();
      const { data, error } = await supabase.rpc("claim_next_clip", {
        p_annotator_id: userId,
      });

      if (error) {
        throw new Error(error.message);
      }

      const claimed = Array.isArray(data) ? data[0] : null;
      if (!claimed) {
        setFeedback({
          type: "error",
          message: "No clips are currently ready for annotation.",
        });
        return;
      }

      const [protocolRes, annotationsRes] = await Promise.all([
        claimed.protocol_id
          ? supabase
              .from("protocols")
              .select("*")
              .eq("id", claimed.protocol_id)
              .maybeSingle()
          : Promise.resolve({ data: null }),
        supabase
          .from("annotations")
          .select("*")
          .eq("clip_id", claimed.id)
          .order("start_sec", { ascending: true }),
      ]);

      setActiveClip(claimed);
      setProtocol(protocolRes.data ?? null);
      setAnnotations(sortAnnotations(annotationsRes.data ?? []));
      setCurrentTime(0);
      setVideoDuration(claimed.duration_sec ? Number(claimed.duration_sec) : 0);
      setIsPlaying(false);
      setStartInput("0.000");
      setEndInput("");
      setSubtaskLabel("");
      setActionVerb(protocolRes.data?.allowed_verbs?.[0] ?? "");
      setTargetObject("");
      setHandUsed("both");
      setOutcome("success");
      setNotes("");
      router.refresh();
    } catch (err) {
      setFeedback({
        type: "error",
        message: err instanceof Error ? err.message : "Failed to claim clip.",
      });
    } finally {
      setClaiming(false);
    }
  }

  async function handleDeleteSegment(id: string) {
    setFeedback(null);
    setDeletingId(id);
    try {
      const supabase = createClient();
      const { error } = await supabase.from("annotations").delete().eq("id", id);
      if (error) {
        throw new Error(error.message);
      }
      setAnnotations((prev) => prev.filter((item) => item.id !== id));
    } catch (err) {
      setFeedback({
        type: "error",
        message: err instanceof Error ? err.message : "Failed to delete segment.",
      });
    } finally {
      setDeletingId(null);
    }
  }

  async function handleSubmitToQa() {
    if (!activeClip || annotations.length === 0 || submitting) return;
    setFeedback(null);
    setSubmitting(true);
    try {
      const supabase = createClient();
      const { error } = await supabase
        .from("clips")
        .update({
          status: "in_qa",
          rejection_reason: null,
        })
        .eq("id", activeClip.id);

      if (error) {
        throw new Error(error.message);
      }

      const finishedKey = shortKey(activeClip.r2_raw_key);
      setActiveClip(null);
      setProtocol(null);
      setAnnotations([]);
      setSignedUrl(null);
      setCurrentTime(0);
      setVideoDuration(0);
      setIsPlaying(false);
      setStartInput("0.000");
      setEndInput("");
      setSubtaskLabel("");
      setTargetObject("");
      setNotes("");
      setFeedback({
        type: "success",
        message: `Submitted ${finishedKey} to QA. Claim your next clip when ready.`,
      });
      router.refresh();
    } catch (err) {
      setFeedback({
        type: "error",
        message: err instanceof Error ? err.message : "Failed to submit clip to QA.",
      });
    } finally {
      setSubmitting(false);
    }
  }

  function handleFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void handleSaveSegment();
  }

  const parsedStart = Number.parseFloat(startInput);
  const parsedEnd = Number.parseFloat(endInput);
  const activePlayingSegment = annotations.find(
    (ann) =>
      currentTime >= Number(ann.start_sec) && currentTime <= Number(ann.end_sec),
  );

  if (!activeClip) {
    return (
      <div className="mx-auto max-w-lg py-16">
        {feedback ? (
          <div
            role={feedback.type === "error" ? "alert" : "status"}
            className={`mb-4 flex items-center gap-2 rounded-md border px-3 py-2.5 text-xs ${
              feedback.type === "error"
                ? "border-red-900/70 bg-red-950/50 text-red-300"
                : "border-emerald-900/70 bg-emerald-950/40 text-emerald-300"
            }`}
          >
            {feedback.type === "error" ? (
              <AlertCircle className="h-4 w-4 shrink-0" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            )}
            <span>{feedback.message}</span>
          </div>
        ) : null}

        <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-8 text-center">
          <h1 className="text-xl font-semibold tracking-tight text-zinc-100">
            Annotator Workspace
          </h1>
          <p className="mt-2 text-xs leading-relaxed text-zinc-400">
            You have no active clip assigned. Claim the oldest clip in the{" "}
            <code className="rounded border border-zinc-800 bg-zinc-950 px-1 py-0.5 font-mono text-[11px] text-zinc-200">
              ready_for_annotation
            </code>{" "}
            queue to start labeling.
          </p>

          <button
            id="claim-next-clip-btn"
            type="button"
            disabled={claiming}
            onClick={handleClaimNextClip}
            className="mt-6 inline-flex items-center justify-center gap-2 rounded-md border border-zinc-200 bg-zinc-100 px-5 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-60"
          >
            {claiming ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Claiming...
              </>
            ) : (
              "Claim Next Clip"
            )}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight text-zinc-100">
              Annotator Workspace
            </h1>
            {protocol ? (
              <span className="rounded border border-zinc-700 bg-zinc-900 px-2 py-0.5 font-mono text-[11px] text-zinc-300">
                {protocol.title}
              </span>
            ) : null}
          </div>
          <p className="mt-0.5 truncate font-mono text-[11px] text-zinc-500">
            {activeClip.r2_proxy_key ?? activeClip.r2_raw_key}
            {!hasKnownFps ? " · 30 fps fallback" : ` · ${fps} fps`}
          </p>
        </div>

        <button
          id="submit-to-qa-btn"
          type="button"
          disabled={annotations.length === 0 || submitting || saving}
          onClick={handleSubmitToQa}
          title={
            annotations.length === 0
              ? "Add at least one annotation segment before submitting to QA"
              : "Submit this clip to the QA review queue"
          }
          className="inline-flex shrink-0 items-center gap-2 rounded-md border border-emerald-500/70 bg-emerald-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-500 disabled:cursor-not-allowed disabled:border-zinc-800 disabled:bg-zinc-900 disabled:text-zinc-500"
        >
          {submitting ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Send className="h-3.5 w-3.5" />
          )}
          Submit to QA ({annotations.length})
        </button>
      </div>

      {activeClip.rejection_reason ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-md border border-amber-900/80 bg-amber-950/50 px-4 py-3 text-xs text-amber-200"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
          <div>
            <p className="font-semibold text-amber-300">Returned by QA</p>
            <p className="mt-0.5 font-mono text-[11px]">
              {activeClip.rejection_reason}
            </p>
          </div>
        </div>
      ) : null}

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

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* Left: Player + Timeline */}
        <div className="space-y-4 xl:col-span-8">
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
                  playsInline
                  preload="auto"
                  onClick={togglePlay}
                  onPlay={() => setIsPlaying(true)}
                  onPause={() => setIsPlaying(false)}
                  onEnded={() => setIsPlaying(false)}
                  onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                  onSeeked={(e) => setCurrentTime(e.currentTarget.currentTime)}
                  onLoadedMetadata={(e) => {
                    if (Number.isFinite(e.currentTarget.duration)) {
                      setVideoDuration(e.currentTarget.duration);
                    }
                  }}
                  className="h-full w-full cursor-pointer object-contain"
                />
              ) : null}
            </div>

            {/* Transport + Frame Readout */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-800 bg-zinc-950/80 px-4 py-2.5">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => stepBy(-1.0)}
                  title="Back 1.0s (Shift+ArrowLeft)"
                  className="rounded border border-zinc-800 bg-zinc-900 p-1.5 text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100"
                >
                  <ChevronsLeft className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => stepBy(-1 / fps)}
                  title="Back 1 frame (ArrowLeft)"
                  className="rounded border border-zinc-800 bg-zinc-900 p-1.5 text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={togglePlay}
                  title="Play / Pause (Space)"
                  className="rounded border border-zinc-700 bg-zinc-800 p-1.5 text-zinc-100 hover:bg-zinc-700"
                >
                  {isPlaying ? (
                    <Pause className="h-3.5 w-3.5" />
                  ) : (
                    <Play className="h-3.5 w-3.5" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => stepBy(1 / fps)}
                  title="Forward 1 frame (ArrowRight)"
                  className="rounded border border-zinc-800 bg-zinc-900 p-1.5 text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => stepBy(1.0)}
                  title="Forward 1.0s (Shift+ArrowRight)"
                  className="rounded border border-zinc-800 bg-zinc-900 p-1.5 text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100"
                >
                  <ChevronsRight className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-4 font-mono text-xs tabular-nums">
                <span className="text-zinc-100">
                  {formatTimecodeMs(currentTime)}
                  <span className="text-zinc-600">
                    {" "}
                    / {formatTimecodeMs(effectiveDuration)}
                  </span>
                </span>
                <span className="rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-[11px] text-zinc-300">
                  F{currentFrame}
                  {totalFrames > 0 ? (
                    <span className="text-zinc-500"> / {totalFrames}</span>
                  ) : null}
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setStartInput(currentTime.toFixed(3))}
                  className="rounded border border-zinc-800 bg-zinc-900 px-2 py-1 font-mono text-[11px] text-zinc-200 hover:bg-zinc-800"
                >
                  In [i]
                </button>
                <button
                  type="button"
                  onClick={() => setEndInput(currentTime.toFixed(3))}
                  className="rounded border border-zinc-800 bg-zinc-900 px-2 py-1 font-mono text-[11px] text-zinc-200 hover:bg-zinc-800"
                >
                  Out [o]
                </button>
              </div>
            </div>

            {/* Interactive Timeline */}
            <div className="border-t border-zinc-800 bg-zinc-950/60 p-4">
              <SegmentTimeline
                durationSec={effectiveDuration}
                currentTime={currentTime}
                annotations={annotations}
                activeSegmentId={activePlayingSegment?.id ?? null}
                selectionStartSec={
                  Number.isFinite(parsedStart) ? parsedStart : null
                }
                selectionEndSec={Number.isFinite(parsedEnd) ? parsedEnd : null}
                onSeek={seekTo}
              />

              <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t border-zinc-800/80 pt-2.5 font-mono text-[10px] text-zinc-500">
                <span>
                  <kbd className="rounded border border-zinc-700 bg-zinc-900 px-1 text-zinc-300">
                    Space
                  </kbd>{" "}
                  Play/Pause
                </span>
                <span>
                  <kbd className="rounded border border-zinc-700 bg-zinc-900 px-1 text-zinc-300">
                    ←/→
                  </kbd>{" "}
                  ±1 frame
                </span>
                <span>
                  <kbd className="rounded border border-zinc-700 bg-zinc-900 px-1 text-zinc-300">
                    Shift+←/→
                  </kbd>{" "}
                  ±1.0s
                </span>
                <span>
                  <kbd className="rounded border border-zinc-700 bg-zinc-900 px-1 text-zinc-300">
                    i
                  </kbd>{" "}
                  Set In
                </span>
                <span>
                  <kbd className="rounded border border-zinc-700 bg-zinc-900 px-1 text-zinc-300">
                    o
                  </kbd>{" "}
                  Set Out
                </span>
                <span>
                  <kbd className="rounded border border-zinc-700 bg-zinc-900 px-1 text-zinc-300">
                    Ctrl/⌘+Enter
                  </kbd>{" "}
                  Save
                </span>
              </div>
            </div>
          </div>

          {/* Saved Segments List */}
          <section className="overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900/60">
            <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3">
              <h2 className="text-sm font-semibold text-zinc-100">
                Saved Segments
              </h2>
              <span className="font-mono text-xs tabular-nums text-zinc-500">
                {annotations.length} segment{annotations.length === 1 ? "" : "s"}
              </span>
            </div>

            <div className="divide-y divide-zinc-800/70">
              {annotations.length === 0 ? (
                <p className="px-4 py-8 text-center text-xs text-zinc-500">
                  No segments yet. Mark In/Out with <kbd className="font-mono text-zinc-300">i</kbd> /{" "}
                  <kbd className="font-mono text-zinc-300">o</kbd> and save your first action.
                </p>
              ) : (
                annotations.map((ann) => {
                  const isActive = activePlayingSegment?.id === ann.id;
                  return (
                    <div
                      key={ann.id}
                      className={`flex flex-wrap items-start justify-between gap-3 px-4 py-3 text-xs transition-colors ${
                        isActive ? "bg-zinc-800/50" : "hover:bg-zinc-900/80"
                      }`}
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-[11px] tabular-nums text-zinc-200">
                            {formatTimecodeMs(Number(ann.start_sec))} –{" "}
                            {formatTimecodeMs(Number(ann.end_sec))}
                          </span>
                          <span
                            className={`rounded border px-1.5 py-0.5 font-mono text-[10px] uppercase ${OUTCOME_BADGE_CLASS[ann.outcome]}`}
                          >
                            {ann.outcome}
                          </span>
                          <span className="rounded border border-zinc-700 bg-zinc-950 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                            {ann.action_verb}
                          </span>
                          <span className="font-mono text-[10px] text-zinc-500">
                            {ann.hand_used}
                          </span>
                        </div>
                        <p className="font-medium text-zinc-100">
                          {ann.subtask_label}{" "}
                          <span className="font-normal text-zinc-400">
                            → {ann.target_object}
                          </span>
                        </p>
                        {ann.notes ? (
                          <p className="text-[11px] text-zinc-400">{ann.notes}</p>
                        ) : null}
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => seekTo(Number(ann.start_sec))}
                          className="inline-flex items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] font-medium text-zinc-200 hover:bg-zinc-800"
                        >
                          <Crosshair className="h-3 w-3" />
                          Seek
                        </button>
                        <button
                          type="button"
                          disabled={deletingId === ann.id}
                          onClick={() => handleDeleteSegment(ann.id)}
                          aria-label={`Delete segment ${ann.subtask_label}`}
                          className="inline-flex items-center gap-1 rounded border border-zinc-800 bg-zinc-950 px-2 py-1 text-[11px] font-medium text-red-400 hover:border-red-900/80 hover:bg-red-950/40 disabled:opacity-50"
                        >
                          <Trash2 className="h-3 w-3" />
                          Delete
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </section>
        </div>

        {/* Right: Segment Form */}
        <section className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-5 xl:col-span-4 xl:self-start">
          <h2 className="text-sm font-semibold text-zinc-100">Add Segment</h2>
          <p className="mt-0.5 text-xs text-zinc-400">
            Log contiguous temporal actions using allowed protocol verbs.
          </p>

          <form onSubmit={handleFormSubmit} className="mt-4 space-y-3.5">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label
                  htmlFor="seg-start"
                  className="block font-mono text-[11px] text-zinc-400"
                >
                  start_sec
                </label>
                <input
                  id="seg-start"
                  type="number"
                  step="0.001"
                  min="0"
                  required
                  value={startInput}
                  onChange={(e) => setStartInput(e.target.value)}
                  className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-2 font-mono text-xs tabular-nums text-zinc-100 focus:border-zinc-500 focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="seg-end"
                  className="block font-mono text-[11px] text-zinc-400"
                >
                  end_sec
                </label>
                <input
                  id="seg-end"
                  type="number"
                  step="0.001"
                  min="0"
                  required
                  value={endInput}
                  onChange={(e) => setEndInput(e.target.value)}
                  placeholder="0.000"
                  className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-2 font-mono text-xs tabular-nums text-zinc-100 placeholder:text-zinc-600 focus:border-zinc-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label
                htmlFor="seg-subtask"
                className="block font-mono text-[11px] text-zinc-400"
              >
                subtask_label
              </label>
              <input
                id="seg-subtask"
                type="text"
                required
                value={subtaskLabel}
                onChange={(e) => setSubtaskLabel(e.target.value)}
                placeholder="fold left sleeve inward"
                className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-2 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-zinc-500 focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label
                  htmlFor="seg-verb"
                  className="block font-mono text-[11px] text-zinc-400"
                >
                  action_verb
                </label>
                <select
                  id="seg-verb"
                  required
                  value={actionVerb}
                  onChange={(e) => setActionVerb(e.target.value)}
                  className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-2 font-mono text-xs text-zinc-100 focus:border-zinc-500 focus:outline-none"
                >
                  {allowedVerbs.length === 0 ? (
                    <option value="">No verbs configured</option>
                  ) : (
                    allowedVerbs.map((verb) => (
                      <option key={verb} value={verb}>
                        {verb}
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="seg-object"
                  className="block font-mono text-[11px] text-zinc-400"
                >
                  target_object
                </label>
                <input
                  id="seg-object"
                  type="text"
                  required
                  value={targetObject}
                  onChange={(e) => setTargetObject(e.target.value)}
                  placeholder="t-shirt sleeve"
                  className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-2 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-zinc-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label
                  htmlFor="seg-hand"
                  className="block font-mono text-[11px] text-zinc-400"
                >
                  hand_used
                </label>
                <select
                  id="seg-hand"
                  value={handUsed}
                  onChange={(e) => setHandUsed(e.target.value as HandUsed)}
                  className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-2 font-mono text-xs text-zinc-100 focus:border-zinc-500 focus:outline-none"
                >
                  <option value="left">left</option>
                  <option value="right">right</option>
                  <option value="both">both</option>
                </select>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="seg-outcome"
                  className="block font-mono text-[11px] text-zinc-400"
                >
                  outcome
                </label>
                <select
                  id="seg-outcome"
                  value={outcome}
                  onChange={(e) => setOutcome(e.target.value as AnnotationOutcome)}
                  className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-2 font-mono text-xs text-zinc-100 focus:border-zinc-500 focus:outline-none"
                >
                  <option value="success">success</option>
                  <option value="failure">failure</option>
                  <option value="recovery">recovery</option>
                </select>
              </div>
            </div>

            <div className="space-y-1">
              <label
                htmlFor="seg-notes"
                className="block font-mono text-[11px] text-zinc-400"
              >
                notes (optional)
              </label>
              <textarea
                id="seg-notes"
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Edge case or occlusion notes..."
                className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-2 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-zinc-500 focus:outline-none"
              />
            </div>

            <button
              id="save-segment-btn"
              type="submit"
              disabled={saving || allowedVerbs.length === 0}
              className="flex w-full items-center justify-center gap-1.5 rounded-md border border-zinc-200 bg-zinc-100 px-3 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-50"
            >
              {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Plus className="h-3.5 w-3.5" />
              )}
              {saving ? "Saving..." : "Save Segment"}
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}
