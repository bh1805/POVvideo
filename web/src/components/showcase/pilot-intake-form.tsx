"use client";

import { useState, type FormEvent } from "react";
import { AlertCircle, CheckCircle2, Loader2, Send } from "lucide-react";
import type { PilotDeliveryFormat, PilotResolution } from "@/lib/types";

interface PilotIntakeFormProps {
  defaultVertical: string;
}

const VERTICAL_OPTIONS = [
  { value: "laundry", label: "Laundry & Deformable Fabrics" },
  { value: "kitchen", label: "Kitchen & Food Manipulation" },
  { value: "warehouse", label: "Warehouse Pick / Pack" },
  { value: "assembly", label: "Dexterous Assembly / Tools" },
  { value: "household", label: "General Household Tasks" },
  { value: "custom", label: "Other / Custom Vertical" },
];

export function PilotIntakeForm({ defaultVertical }: PilotIntakeFormProps) {
  const initialOption = VERTICAL_OPTIONS.some((o) => o.value === defaultVertical)
    ? defaultVertical
    : "laundry";

  const [labName, setLabName] = useState("");
  const [contactName, setContactName] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [verticalChoice, setVerticalChoice] = useState(initialOption);
  const [customVertical, setCustomVertical] = useState("");
  const [targetHours, setTargetHours] = useState("50");
  const [minResolution, setMinResolution] = useState<PilotResolution>("1080p");
  const [minFps, setMinFps] = useState<24 | 30 | 60>(30);
  const [deliveryFormat, setDeliveryFormat] =
    useState<PilotDeliveryFormat>("parquet_mp4");
  const [useCaseNotes, setUseCaseNotes] = useState("");
  const [website, setWebsite] = useState(""); // honeypot

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setConfirmation(null);

    const vertical =
      verticalChoice === "custom" ? customVertical.trim() : verticalChoice;
    const parsedHours = Number(targetHours);

    if (labName.trim().length < 2) {
      setError("Please enter your lab or company name.");
      return;
    }
    if (contactName.trim().length < 2) {
      setError("Please enter a primary contact name.");
      return;
    }
    if (!vertical || vertical.length < 2) {
      setError("Please specify your target manipulation vertical.");
      return;
    }
    if (!Number.isInteger(parsedHours) || parsedHours < 10 || parsedHours > 5000) {
      setError("Target hours must be a whole number between 10 and 5,000.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/pilot-leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          lab_name: labName.trim(),
          contact_name: contactName.trim(),
          contact_email: contactEmail.trim(),
          vertical,
          target_hours: parsedHours,
          min_resolution: minResolution,
          min_fps: minFps,
          delivery_format: deliveryFormat,
          use_case_notes: useCaseNotes.trim(),
          website,
        }),
      });

      const body = (await res.json()) as {
        ok?: boolean;
        message?: string;
        error?: string;
      };

      if (!res.ok || !body.ok) {
        throw new Error(body.error ?? "Unable to submit pilot request.");
      }

      setConfirmation(
        body.message ??
          `Received ${parsedHours}-hour pilot request for ${labName.trim()}.`,
      );
      setLabName("");
      setContactName("");
      setContactEmail("");
      setCustomVertical("");
      setTargetHours("50");
      setUseCaseNotes("");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to submit pilot request.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {/* Hidden honeypot field against automated spam */}
      <div className="hidden" aria-hidden="true">
        <label htmlFor="pilot-website">Website</label>
        <input
          id="pilot-website"
          type="text"
          tabIndex={-1}
          autoComplete="off"
          value={website}
          onChange={(e) => setWebsite(e.target.value)}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label
            htmlFor="pilot-lab-name"
            className="block text-xs font-medium text-zinc-300"
          >
            Lab / Organization *
          </label>
          <input
            id="pilot-lab-name"
            type="text"
            required
            maxLength={160}
            placeholder="Stanford Manipulation Lab"
            value={labName}
            onChange={(e) => setLabName(e.target.value)}
            className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-zinc-500 focus:outline-none"
          />
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="pilot-contact-name"
            className="block text-xs font-medium text-zinc-300"
          >
            Contact Name *
          </label>
          <input
            id="pilot-contact-name"
            type="text"
            required
            maxLength={120}
            placeholder="Dr. Alex Chen"
            value={contactName}
            onChange={(e) => setContactName(e.target.value)}
            className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-zinc-500 focus:outline-none"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label
            htmlFor="pilot-contact-email"
            className="block text-xs font-medium text-zinc-300"
          >
            Work Email *
          </label>
          <input
            id="pilot-contact-email"
            type="email"
            required
            maxLength={254}
            placeholder="alex@robotics-lab.edu"
            value={contactEmail}
            onChange={(e) => setContactEmail(e.target.value)}
            className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-zinc-500 focus:outline-none"
          />
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="pilot-vertical"
            className="block text-xs font-medium text-zinc-300"
          >
            Target Vertical *
          </label>
          <select
            id="pilot-vertical"
            value={verticalChoice}
            onChange={(e) => setVerticalChoice(e.target.value)}
            className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 focus:border-zinc-500 focus:outline-none"
          >
            {VERTICAL_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {verticalChoice === "custom" ? (
        <div className="space-y-1.5">
          <label
            htmlFor="pilot-custom-vertical"
            className="block text-xs font-medium text-zinc-300"
          >
            Custom Vertical Name *
          </label>
          <input
            id="pilot-custom-vertical"
            type="text"
            required
            maxLength={80}
            placeholder="e.g., cable routing, lab pipetting"
            value={customVertical}
            onChange={(e) => setCustomVertical(e.target.value)}
            className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-zinc-500 focus:outline-none"
          />
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <div className="space-y-1.5">
          <label
            htmlFor="pilot-target-hours"
            className="block text-xs font-medium text-zinc-300"
          >
            Target Hours
          </label>
          <input
            id="pilot-target-hours"
            type="number"
            min={10}
            max={5000}
            step={5}
            required
            value={targetHours}
            onChange={(e) => setTargetHours(e.target.value)}
            className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-xs tabular-nums text-zinc-100 focus:border-zinc-500 focus:outline-none"
          />
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="pilot-resolution"
            className="block text-xs font-medium text-zinc-300"
          >
            Min Resolution
          </label>
          <select
            id="pilot-resolution"
            value={minResolution}
            onChange={(e) => setMinResolution(e.target.value as PilotResolution)}
            className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-100 focus:border-zinc-500 focus:outline-none"
          >
            <option value="720p">720p</option>
            <option value="1080p">1080p</option>
            <option value="1440p">1440p</option>
            <option value="4k">4K</option>
          </select>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="pilot-fps"
            className="block text-xs font-medium text-zinc-300"
          >
            Min FPS
          </label>
          <select
            id="pilot-fps"
            value={minFps}
            onChange={(e) => setMinFps(Number(e.target.value) as 24 | 30 | 60)}
            className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-xs tabular-nums text-zinc-100 focus:border-zinc-500 focus:outline-none"
          >
            <option value={24}>24 fps</option>
            <option value={30}>30 fps</option>
            <option value={60}>60 fps</option>
          </select>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="pilot-format"
            className="block text-xs font-medium text-zinc-300"
          >
            Delivery Format
          </label>
          <select
            id="pilot-format"
            value={deliveryFormat}
            onChange={(e) =>
              setDeliveryFormat(e.target.value as PilotDeliveryFormat)
            }
            className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-100 focus:border-zinc-500 focus:outline-none"
          >
            <option value="parquet_mp4">Parquet + MP4</option>
            <option value="webdataset">WebDataset</option>
            <option value="lerobot_v2">LeRobot v2</option>
            <option value="custom">Custom Schema</option>
          </select>
        </div>
      </div>

      <div className="space-y-1.5">
        <label
          htmlFor="pilot-notes"
          className="block text-xs font-medium text-zinc-300"
        >
          Action Taxonomy, Camera Mount, or QA Requirements
        </label>
        <textarea
          id="pilot-notes"
          rows={3}
          maxLength={2000}
          placeholder="Specify target verbs, environment diversity, wrist/head-mount constraints, or privacy requirements..."
          value={useCaseNotes}
          onChange={(e) => setUseCaseNotes(e.target.value)}
          className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-zinc-500 focus:outline-none"
        />
      </div>

      {error ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-md border border-red-900/70 bg-red-950/50 px-3 py-2.5 text-xs text-red-300"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}

      {confirmation ? (
        <div
          role="status"
          className="flex items-start gap-2 rounded-md border border-emerald-900/70 bg-emerald-950/40 px-3 py-2.5 text-xs text-emerald-300"
        >
          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{confirmation}</span>
        </div>
      ) : null}

      <div className="flex flex-col items-start justify-between gap-3 pt-1 sm:flex-row sm:items-center">
        <p className="font-mono text-[11px] text-zinc-500">
          Stored securely in Supabase (
          <code className="text-zinc-400">pilot_leads</code>, insert-only public RLS).
        </p>
        <button
          id="submit-pilot-lead-btn"
          type="submit"
          disabled={submitting}
          className="inline-flex w-full items-center justify-center gap-2 rounded-md border border-zinc-200 bg-zinc-100 px-4 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
        >
          {submitting ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Submitting...
            </>
          ) : (
            <>
              <Send className="h-3.5 w-3.5" />
              Request 50-Hour Paid Pilot
            </>
          )}
        </button>
      </div>
    </form>
  );
}
