"use client";

import type { MouseEvent } from "react";
import { formatTimecodeMs } from "@/lib/format";
import type { AnnotationOutcome, AnnotationRow } from "@/lib/types";

interface SegmentTimelineProps {
  durationSec: number;
  currentTime: number;
  annotations: AnnotationRow[];
  activeSegmentId?: string | null;
  selectionStartSec?: number | null;
  selectionEndSec?: number | null;
  onSeek: (timeSec: number) => void;
  onSelectSegment?: (annotation: AnnotationRow) => void;
}

const OUTCOME_BLOCK_CLASS: Record<AnnotationOutcome, string> = {
  success: "border-emerald-400/80 bg-emerald-500/75 hover:bg-emerald-400/90",
  failure: "border-red-400/80 bg-red-500/75 hover:bg-red-400/90",
  recovery: "border-amber-400/80 bg-amber-500/75 hover:bg-amber-400/90",
};

export function SegmentTimeline({
  durationSec,
  currentTime,
  annotations,
  activeSegmentId = null,
  selectionStartSec = null,
  selectionEndSec = null,
  onSeek,
  onSelectSegment,
}: SegmentTimelineProps) {
  const safeDuration = durationSec > 0 ? durationSec : 0;

  function toPct(sec: number): number {
    if (safeDuration <= 0) return 0;
    return Math.min(100, Math.max(0, (sec / safeDuration) * 100));
  }

  function handleTrackClick(event: MouseEvent<HTMLDivElement>) {
    if (safeDuration <= 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    onSeek(ratio * safeDuration);
  }

  const rangeStart =
    selectionStartSec !== null && Number.isFinite(selectionStartSec)
      ? selectionStartSec
      : null;
  const rangeEnd =
    selectionEndSec !== null && Number.isFinite(selectionEndSec)
      ? selectionEndSec
      : null;
  const hasValidRange =
    rangeStart !== null && rangeEnd !== null && rangeEnd > rangeStart;

  const playheadPct = toPct(currentTime);
  const ticks = [0, 0.25, 0.5, 0.75, 1];

  return (
    <div className="space-y-1.5 select-none">
      <div
        role="slider"
        tabIndex={0}
        aria-label="Segment timeline scrubber"
        aria-valuemin={0}
        aria-valuemax={Math.round(safeDuration * 1000) / 1000}
        aria-valuenow={Math.round(currentTime * 1000) / 1000}
        onClick={handleTrackClick}
        className="relative h-12 w-full cursor-pointer overflow-hidden rounded-md border border-zinc-800 bg-zinc-950"
      >
        {/* Subtle progress fill */}
        <div
          className="pointer-events-none absolute inset-y-0 left-0 bg-zinc-800/35"
          style={{ width: `${playheadPct}%` }}
        />

        {/* Active [In, Out] selection range */}
        {rangeStart !== null && rangeEnd !== null && hasValidRange ? (
          <div
            className="pointer-events-none absolute inset-y-0 border-x-2 border-zinc-100 bg-zinc-100/15"
            style={{
              left: `${toPct(rangeStart)}%`,
              width: `${Math.max(0.4, toPct(rangeEnd) - toPct(rangeStart))}%`,
            }}
          />
        ) : null}

        {/* Single In / Out bracket markers when only one endpoint is set */}
        {!hasValidRange && rangeStart !== null ? (
          <div
            className="pointer-events-none absolute inset-y-0 w-0.5 bg-zinc-200"
            style={{ left: `${toPct(rangeStart)}%` }}
            title={`In: ${formatTimecodeMs(rangeStart)}`}
          />
        ) : null}
        {!hasValidRange && rangeEnd !== null ? (
          <div
            className="pointer-events-none absolute inset-y-0 w-0.5 bg-zinc-400"
            style={{ left: `${toPct(rangeEnd)}%` }}
            title={`Out: ${formatTimecodeMs(rangeEnd)}`}
          />
        ) : null}

        {/* Saved annotation blocks */}
        {safeDuration > 0
          ? annotations.map((ann) => {
              const startPct = toPct(Number(ann.start_sec));
              const endPct = toPct(Number(ann.end_sec));
              const widthPct = Math.max(0.8, endPct - startPct);
              const isActive = activeSegmentId === ann.id;
              return (
                <button
                  key={ann.id}
                  type="button"
                  title={`${ann.action_verb}: ${ann.subtask_label} (${formatTimecodeMs(Number(ann.start_sec))} – ${formatTimecodeMs(Number(ann.end_sec))})`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSeek(Number(ann.start_sec));
                    onSelectSegment?.(ann);
                  }}
                  className={`absolute top-2 bottom-2 rounded-[3px] border transition-colors ${OUTCOME_BLOCK_CLASS[ann.outcome]} ${
                    isActive ? "ring-2 ring-white ring-offset-1 ring-offset-zinc-950" : ""
                  }`}
                  style={{
                    left: `${startPct}%`,
                    width: `${widthPct}%`,
                  }}
                >
                  <span className="sr-only">
                    Seek to {ann.subtask_label}
                  </span>
                </button>
              );
            })
          : null}

        {/* Playhead cursor */}
        <div
          className="pointer-events-none absolute inset-y-0 z-10 w-0.5 bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.6)]"
          style={{ left: `${playheadPct}%` }}
        />
      </div>

      <div className="flex items-center justify-between font-mono text-[10px] tabular-nums text-zinc-500">
        {ticks.map((tick) => (
          <span key={tick}>{formatTimecodeMs(safeDuration * tick)}</span>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-4 pt-0.5 text-[10px] text-zinc-500">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-[2px] bg-emerald-500/80" />
          success
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-[2px] bg-red-500/80" />
          failure
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-[2px] bg-amber-500/80" />
          recovery
        </span>
        {selectionStartSec !== null || selectionEndSec !== null ? (
          <span className="inline-flex items-center gap-1.5 text-zinc-300">
            <span className="h-2 w-2 rounded-[2px] border border-zinc-200 bg-zinc-200/20" />
            active [In, Out]
          </span>
        ) : null}
      </div>
    </div>
  );
}
