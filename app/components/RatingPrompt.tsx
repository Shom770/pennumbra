"use client";

import { useEffect, useState } from "react";
import type { Place } from "../utils/place";

interface RateableEvent {
  placeKey: string;
  placeName: string;
  mode: "sunset" | "sunrise";
  eventDate: string;
  timezone: string;
}

const CHOICES = [
  { rating: "dull", label: "dull" },
  { rating: "nice", label: "nice" },
  { rating: "wow", label: "wow" },
  { rating: "missed", label: "couldn't see it" },
] as const;

const DISMISSED_KEY = "pn-rating-dismissed";
const eventId = (event: RateableEvent) => `${event.placeKey} ${event.mode} ${event.eventDate}`;

// Storage can be blocked; then the prompt just comes back on the next visit.
function readDismissed(): string | null {
  try {
    return localStorage.getItem(DISMISSED_KEY);
  } catch {
    return null;
  }
}

function whichEvent({ mode, eventDate, timezone }: RateableEvent): string {
  const today = new Intl.DateTimeFormat("en-CA", {
    year: "numeric", month: "2-digit", day: "2-digit", timeZone: timezone,
  }).format(new Date());
  if (mode === "sunset") return eventDate === today ? "tonight's sunset" : "last night's sunset";
  return eventDate === today ? "this morning's sunrise" : "yesterday's sunrise";
}

/** Someone checking Tokyo from New York didn't see Tokyo's sunset. */
function isLocalTo(timezone: string): boolean {
  const offset = (timeZone?: string) =>
    new Date().toLocaleString("en-US", { timeZone, dateStyle: "short", timeStyle: "short" });
  return offset() === offset(timezone);
}

export default function RatingPrompt({ place }: { place: Place }) {
  const { latitude, longitude } = place;
  const [event, setEvent] = useState<RateableEvent | null>(null);
  const [status, setStatus] = useState<"asking" | "saving" | "error" | "done">("asking");
  const [predictedScore, setPredictedScore] = useState<number | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ lat: String(latitude), lon: String(longitude) });
    fetch(`/api/ratings?${params}`, { signal: controller.signal })
      .then((response) => (response.ok ? response.json() : { event: null }))
      .then((body: { event: RateableEvent | null }) => {
        if (body.event && isLocalTo(body.event.timezone) && readDismissed() !== eventId(body.event)) {
          setEvent(body.event);
        }
      })
      // Rating is optional, so a failed lookup simply means no prompt.
      .catch(() => {});
    return () => controller.abort();
  }, [latitude, longitude]);

  if (!event) return null;

  const dismiss = () => {
    try {
      localStorage.setItem(DISMISSED_KEY, eventId(event));
    } catch {}
    setEvent(null);
  };

  const rate = async (rating: (typeof CHOICES)[number]["rating"]) => {
    setStatus("saving");
    try {
      const response = await fetch("/api/ratings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ placeKey: event.placeKey, mode: event.mode, eventDate: event.eventDate, rating }),
      });
      if (!response.ok) throw new Error("Rating failed.");
      const body = (await response.json()) as { predictedScore: number };
      setPredictedScore(rating === "missed" ? null : body.predictedScore);
      setStatus("done");
    } catch {
      setStatus("error");
    }
  };

  return (
    <aside
      aria-label={`Rate ${whichEvent(event)}`}
      className="fixed inset-x-3 bottom-3 z-30 mx-auto max-w-md rounded-2xl border border-[rgba(255,236,214,.25)] bg-[#211744] p-4 text-[#fff2e2] shadow-2xl"
    >
      <div className="flex items-start justify-between gap-3">
        <p role="status" className="m-0 text-base font-bold">
          {status === "done"
            ? predictedScore === null
              ? "Thanks, that helps too."
              : `Thanks! We'd predicted ${predictedScore} / 100.`
            : `How was ${whichEvent(event)} near ${event.placeName}?`}
        </p>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Close"
          className="pn-interactive pn-button -mr-1 -mt-1 cursor-pointer rounded-full border-0 bg-transparent px-2 py-1 text-lg leading-none text-[#b9a8d9]"
        >
          ×
        </button>
      </div>
      {status !== "done" && (
        <div className="mt-3 flex flex-wrap gap-2">
          {CHOICES.map(({ rating, label }) => (
            <button
              key={rating}
              type="button"
              disabled={status === "saving"}
              onClick={() => rate(rating)}
              className="pn-interactive cursor-pointer rounded-full border border-white/25 bg-white/5 px-4 py-2 text-sm font-bold text-[#fff2e2] hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-[#ffd166] disabled:opacity-50"
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {status === "error" && (
        <p role="alert" className="m-0 mt-2 text-sm text-[#ffb88c]">That didn&apos;t save. Try again.</p>
      )}
    </aside>
  );
}
