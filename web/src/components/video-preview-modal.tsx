"use client";

import { useEffect, useState } from "react";
import { AlertCircle, Loader2, X } from "lucide-react";

interface VideoPreviewModalProps {
  mediaKey: string | null;
  title: string;
  onClose: () => void;
}

export function VideoPreviewModal({
  mediaKey,
  title,
  onClose,
}: VideoPreviewModalProps) {
  const [signedUrl, setSignedUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!mediaKey) {
      setSignedUrl(null);
      setError(null);
      return;
    }

    const controller = new AbortController();
    let active = true;

    async function load() {
      setLoading(true);
      setError(null);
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
        if (active) {
          setSignedUrl(body.url);
        }
      } catch (err) {
        if (!active || (err instanceof Error && err.name === "AbortError")) {
          return;
        }
        setError(
          err instanceof Error ? err.message : "Unable to load video preview.",
        );
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    void load();

    return () => {
      active = false;
      controller.abort();
    };
  }, [mediaKey]);

  useEffect(() => {
    if (!mediaKey) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mediaKey, onClose]);

  if (!mediaKey) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Preview ${title}`}
    >
      <div
        className="w-full max-w-4xl overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3">
          <div className="min-w-0">
            <h2 className="truncate text-sm font-medium text-zinc-100">
              {title}
            </h2>
            <p className="truncate font-mono text-[11px] text-zinc-500">
              {mediaKey}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close preview"
            className="rounded-md border border-zinc-800 p-1.5 text-zinc-400 transition-colors hover:bg-zinc-900 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex min-h-[320px] items-center justify-center bg-black p-4">
          {loading ? (
            <div className="flex items-center gap-2 text-xs text-zinc-400">
              <Loader2 className="h-4 w-4 animate-spin" />
              Signing playback URL...
            </div>
          ) : error ? (
            <div className="flex items-center gap-2 rounded-md border border-red-900/70 bg-red-950/50 px-3 py-2 text-xs text-red-300">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          ) : signedUrl ? (
            <video
              controls
              autoPlay
              playsInline
              className="max-h-[70vh] w-full rounded bg-black"
              src={signedUrl}
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}
