"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { isPenn, placeHref, type Place } from "../utils/place";

interface PlaceResult extends Place {
  id: number;
  detail: string;
}

type Search =
  | { status: "idle" | "loading" | "error" }
  | { status: "done"; places: PlaceResult[] };

const ROW =
  "block w-full cursor-pointer rounded-lg border-0 bg-transparent px-3 py-2 text-left text-sm font-semibold text-[#fff2e2] hover:bg-white/10 focus-visible:bg-white/10 focus-visible:outline-2 focus-visible:outline-[#ffd166]";

export default function PlacePicker({ place }: { place: Place }) {
  const router = useRouter();
  const [isNavigating, startNavigation] = useTransition();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState<Search>({ status: "idle" });
  const [active, setActive] = useState(0);
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  const trimmed = query.trim();
  const places = search.status === "done" ? search.places : [];

  useEffect(() => {
    if (trimmed.length < 2) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`/api/places?q=${encodeURIComponent(trimmed)}`, {
          signal: controller.signal,
        });
        if (!response.ok) throw new Error("Place search failed.");
        const body = (await response.json()) as { places: PlaceResult[] };
        setActive(0);
        setSearch({ status: "done", places: body.places });
      } catch {
        if (!controller.signal.aborted) setSearch({ status: "error" });
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [trimmed]);

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [open]);

  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };

  const go = (href: string) => {
    close();
    setQuery("");
    setSearch({ status: "idle" });
    startNavigation(() => router.push(href));
  };

  const changeQuery = (value: string) => {
    setQuery(value);
    // Old matches no longer fit the text, so Enter must not pick one of them.
    setSearch({ status: value.trim().length < 2 ? "idle" : "loading" });
  };

  const locate = () => {
    setLocationError("");
    if (!navigator.geolocation) {
      setLocationError("This browser can't share your location. Try searching instead.");
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setLocating(false);
        go(placeHref({ latitude: coords.latitude, longitude: coords.longitude }));
      },
      (error) => {
        setLocating(false);
        setLocationError(
          error.code === error.PERMISSION_DENIED
            ? "Location access is blocked. Try searching instead."
            : "Couldn't find your location. Try searching instead.",
        );
      },
      { timeout: 10_000, maximumAge: 600_000 },
    );
  };

  const onInputKeyDown = (event: React.KeyboardEvent) => {
    if (event.nativeEvent.isComposing || !places.length) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((active + step + places.length) % places.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      go(placeHref(places[active]));
    }
  };

  const status =
    search.status === "loading" ? "searching…"
    : search.status === "error" ? "Search isn't working right now. Try again in a moment."
    : search.status === "done" && !places.length ? `No places match “${trimmed}”.`
    : "";

  return (
    <div
      ref={root}
      className="relative z-20 mb-4"
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) close();
      }}
    >
      <button
        ref={trigger}
        type="button"
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-busy={isNavigating}
        onClick={() => setOpen(!open)}
        className="pn-interactive pn-button flex max-w-[86vw] cursor-pointer items-center gap-2 rounded-full border border-[rgba(255,236,214,.35)] bg-[rgba(20,13,46,.45)] px-4 py-2 text-sm font-bold text-[#fff2e2] backdrop-blur-sm"
      >
        <span className="truncate">{isNavigating ? "loading forecast…" : place.name}</span>
        <span className="shrink-0 text-[#ffd166]">change</span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Choose a location"
          className="absolute left-1/2 top-full mt-2 w-[min(340px,88vw)] -translate-x-1/2 rounded-2xl border border-[rgba(255,236,214,.25)] bg-[#211744] p-2 text-left shadow-2xl"
        >
          <input
            autoFocus
            type="text"
            role="combobox"
            aria-label="Search for a city"
            aria-autocomplete="list"
            aria-expanded={places.length > 0}
            aria-controls="place-results"
            aria-activedescendant={places.length ? `place-${places[active].id}` : undefined}
            autoComplete="off"
            maxLength={80}
            placeholder="search any city"
            value={query}
            onChange={(event) => changeQuery(event.target.value)}
            onKeyDown={onInputKeyDown}
            className="w-full rounded-lg border border-white/20 bg-[#140d2e] px-3 py-2 text-base text-[#fff2e2] placeholder:text-[#b9a8d9] focus:outline-2 focus:outline-[#ffd166]"
          />
          <ul id="place-results" role="listbox" aria-label="Matching places" className="m-0 list-none p-0">
            {places.map((result, index) => (
              <li
                key={result.id}
                id={`place-${result.id}`}
                role="option"
                aria-selected={index === active}
                onPointerMove={() => setActive(index)}
                onClick={() => go(placeHref(result))}
                className={`mt-1 cursor-pointer rounded-lg px-3 py-2 ${index === active ? "bg-white/10" : ""}`}
              >
                <div className="text-sm font-bold text-[#fff2e2]">{result.name}</div>
                <div className="text-xs text-[#b9a8d9]">{result.detail}</div>
              </li>
            ))}
          </ul>
          <p role="status" className={status ? "m-0 px-3 py-2 text-sm text-[#d9c9f2]" : "sr-only"}>{status}</p>
          <div className="mt-2 border-t border-white/10 pt-2">
            <button type="button" onClick={locate} disabled={locating} className={ROW}>
              {locating ? "finding you…" : "use my location"}
            </button>
            {!isPenn(place) && (
              <button type="button" onClick={() => go("/")} className={ROW}>back to Penn campus</button>
            )}
            {locationError && <p role="alert" className="m-0 px-3 py-2 text-sm text-[#ffb88c]">{locationError}</p>}
          </div>
        </div>
      )}
    </div>
  );
}
