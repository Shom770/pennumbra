"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Breakdown from "./Breakdown";
import LandingPage from "./LandingPage";
import PlacePicker from "./PlacePicker";
import { isPenn, type Place } from "../utils/place";
import type { SkylineScenes } from "../utils/skyline/types";

type Mode = "sunset" | "sunrise";

interface ApiModelMetrics {
  role: "alpha" | "beta";
  highCloudCover: number;
  lowCloudCover: number;
  relativeHumidity: number;
  aerosolOpticalDepth: number;
  score: number;
}

type ApiForecast = {
  mode: Mode;
  timezone: string;
  fetchedAt: string;
  sunriseAt: string | null;
  sunsetAt: string | null;
} & (
  | { status: "no-event" }
  | {
      status: "ok";
      modelRunAt: string;
      combinedScore: number;
      models: ApiModelMetrics[];
    }
);

/** Matches the server cache: asking more often would return the same forecast. */
const REFRESH_MS = 15 * 60_000;

function firstUpcomingMode(sunrise: ApiForecast, sunset: ApiForecast): Mode {
  if (!sunrise.sunriseAt) return "sunset";
  if (!sunset.sunsetAt) return "sunrise";
  return new Date(sunrise.sunriseAt).getTime() < new Date(sunset.sunsetAt).getTime()
    ? "sunrise"
    : "sunset";
}

export default function ForecastExperience({
  place,
  initialForecasts,
  skylines,
}: {
  place: Place;
  initialForecasts?: Record<Mode, ApiForecast>;
  skylines?: SkylineScenes;
}) {
  const [mode, setMode] = useState<Mode>(() =>
    initialForecasts
      ? firstUpcomingMode(initialForecasts.sunrise, initialForecasts.sunset)
      : "sunset",
  );
  const [forecasts, setForecasts] = useState<Partial<Record<Mode, ApiForecast>>>(
    initialForecasts ?? {},
  );
  const [failed, setFailed] = useState(false);
  const hasUserSelectedMode = useRef(false);
  const { latitude, longitude } = place;

  useEffect(() => {
    const controller = new AbortController();
    let hasForecast = Boolean(initialForecasts);
    let lastAttempt = hasForecast ? Date.now() : 0;
    const load = (requestedMode: Mode) => {
      const params = new URLSearchParams({
        lat: String(latitude),
        lon: String(longitude),
        mode: requestedMode,
      });
      return fetch(`/api/forecast?${params}`, { signal: controller.signal }).then((response) => {
        if (!response.ok) throw new Error("Forecast request failed.");
        return response.json() as Promise<ApiForecast>;
      });
    };
    const refreshIfDue = () => {
      // Hidden tabs wait, then catch up as soon as someone looks at them again.
      if (document.hidden || Date.now() - lastAttempt < REFRESH_MS) return;
      lastAttempt = Date.now();
      Promise.all([load("sunrise"), load("sunset")])
        .then(([sunrise, sunset]) => {
          hasForecast = true;
          setFailed(false);
          setForecasts({ sunrise, sunset });
          if (!hasUserSelectedMode.current) {
            setMode(firstUpcomingMode(sunrise, sunset));
          }
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return;
          console.error(error);
          // A failed refresh keeps the forecast already on screen.
          if (!hasForecast) setFailed(true);
        });
    };
    refreshIfDue();
    const timer = setInterval(refreshIfDue, 60_000);
    document.addEventListener("visibilitychange", refreshIfDue);
    return () => {
      controller.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshIfDue);
    };
  }, [initialForecasts, latitude, longitude]);

  const activeForecast = forecasts[mode] ?? null;
  const scored = activeForecast?.status === "ok" ? activeForecast : null;
  const noEvent = activeForecast?.status === "no-event";
  const solarForecast = activeForecast ?? forecasts.sunrise ?? forecasts.sunset;
  const live = useMemo(() => {
    if (!scored) return null;
    const alpha = scored.models.find((item) => item.role === "alpha");
    const beta = scored.models.find((item) => item.role === "beta");
    if (!alpha || !beta) return null;
    const mean = (key: "highCloudCover" | "lowCloudCover" | "relativeHumidity" | "aerosolOpticalDepth") =>
      (alpha[key] + beta[key]) / 2;
    return {
      observations: {
        highCloudCover: mean("highCloudCover"),
        lowCloudCover: mean("lowCloudCover"),
        relativeHumidity: mean("relativeHumidity"),
        aerosolOpticalDepth: mean("aerosolOpticalDepth"),
        alpha: {
          highCloudCover: alpha.highCloudCover,
          lowCloudCover: alpha.lowCloudCover,
          relativeHumidity: alpha.relativeHumidity,
        },
        beta: {
          highCloudCover: beta.highCloudCover,
          lowCloudCover: beta.lowCloudCover,
          relativeHumidity: beta.relativeHumidity,
        },
      },
      modelScores: { alpha: alpha.score, beta: beta.score },
    };
  }, [scored]);

  const score = scored?.combinedScore;
  const selectMode = (nextMode: Mode) => {
    hasUserSelectedMode.current = true;
    setMode(nextMode);
  };
  const updatedAt = activeForecast
    ? new Intl.DateTimeFormat("en-US", {
        hour: "numeric",
        minute: "2-digit",
        timeZone: activeForecast.timezone,
      }).format(new Date(activeForecast.fetchedAt)).toLowerCase()
    : "loading live data";

  return (
    <main className="min-h-screen overflow-x-hidden bg-[#140d2e]">
      <LandingPage
        score={score}
        mode={mode}
        onModeChange={selectMode}
        sunriseAt={solarForecast?.sunriseAt ?? undefined}
        sunsetAt={solarForecast?.sunsetAt ?? undefined}
        timeZone={solarForecast?.timezone}
        noEvent={noEvent}
        failed={failed}
        placePicker={<PlacePicker place={place} />}
        skylines={skylines}
        spotsLabel={isPenn(place) ? undefined : "philly spots"}
      />
      <section aria-label="Sunset and sunrise forecast details">
        {noEvent ? (
          <p id="forecast" className="mx-auto max-w-xl px-6 py-16 text-center text-[#d9c9f2]">
            There&apos;s no {mode} here in the next few days, so there&apos;s nothing to score. This
            close to the pole, the sun can stay up, or stay down, for days at a time.
          </p>
        ) : !scored ? (
          <p id="forecast" role="status" className="mx-auto max-w-xl px-6 py-16 text-center text-[#d9c9f2]">
            {failed
              ? `The forecast for ${place.name} didn't load. We'll keep trying.`
              : "loading live data…"}
          </p>
        ) : (
          <Breakdown
            mode={mode}
            score={score}
            updatedAt={updatedAt}
            modelRunAt={scored?.modelRunAt}
            observations={live?.observations}
            modelScores={live?.modelScores}
          />
        )}
      </section>
      <footer className="px-6 pb-8 pt-4 text-center text-xs text-[#b9a8d9]">
        Weather data by{" "}
        <a href="https://open-meteo.com/" className="text-inherit underline">Open-Meteo</a>
        {" "}(<a href="https://creativecommons.org/licenses/by/4.0/" className="text-inherit underline">CC BY 4.0</a>)
        {" "}· Place search by{" "}
        <a href="https://www.geonames.org/" className="text-inherit underline">GeoNames</a>
        <br />
        Skyline ©{" "}
        <a href="https://www.openstreetmap.org/copyright" className="text-inherit underline">OpenStreetMap contributors</a>
        {" "}(ODbL), ©{" "}
        <a href="https://openmaptiles.org/" className="text-inherit underline">OpenMapTiles</a>
        {" "}·{" "}
        <a href="https://openfreemap.org/" className="text-inherit underline">OpenFreeMap</a>
        {" "}· Terrain:{" "}
        <a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md" className="text-inherit underline">Mapzen</a>
        , USGS 3DEP, SRTM, GMTED2010, EU-DEM (Copernicus)
      </footer>
    </main>
  );
}
