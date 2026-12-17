import type { Metadata } from "next";
import ForecastExperience from "./components/ForecastExperience";
import { getLatestForecastMetrics } from "./utils/forecast";
import { isPenn, placeFromQuery, type Place } from "./utils/place";
import { getSkylines } from "./utils/skyline";

export async function generateMetadata({ searchParams }: PageProps<"/">): Promise<Metadata> {
  const place = placeFromQuery(await searchParams);
  return isPenn(place) ? {} : { title: `${place.name} — Pennumbra` };
}

async function loadInitialForecasts({ latitude, longitude }: Place) {
  try {
    const [sunrise, sunset] = await Promise.all([
      getLatestForecastMetrics({ latitude, longitude, mode: "sunrise" }),
      getLatestForecastMetrics({ latitude, longitude, mode: "sunset" }),
    ]);
    return { sunrise, sunset };
  } catch (error) {
    console.error("Server forecast failed; the browser will retry.", error);
    return undefined;
  }
}

// Reading the URL makes this render per request; the forecast fetches underneath
// are still cached for 15 minutes.
export default async function Home({ searchParams }: PageProps<"/">) {
  const place = placeFromQuery(await searchParams);
  const initialForecasts = await loadInitialForecasts(place);
  const skylines = await getSkylines(place, {
    sunset: initialForecasts?.sunset.sunsetAt,
    sunrise: initialForecasts?.sunrise.sunriseAt,
  });
  return (
    <ForecastExperience
      // Forecasts are held in state, so a new place needs a fresh instance.
      key={`${place.latitude},${place.longitude}`}
      place={place}
      initialForecasts={initialForecasts}
      skylines={skylines}
    />
  );
}
