import ForecastExperience from "./components/ForecastExperience";
import { getLatestForecastMetrics } from "./utils/forecast";

// Re-render this page at most every 15 minutes, matching the API cache.
export const revalidate = 900;

const UPENN = { latitude: 39.95388, longitude: -75.19304 };

async function loadInitialForecasts() {
  try {
    const [sunrise, sunset] = await Promise.all([
      getLatestForecastMetrics({ ...UPENN, mode: "sunrise" }),
      getLatestForecastMetrics({ ...UPENN, mode: "sunset" }),
    ]);
    return { sunrise, sunset };
  } catch (error) {
    console.error("Server forecast failed; the browser will retry.", error);
    return undefined;
  }
}

export default async function Home() {
  return <ForecastExperience initialForecasts={await loadInitialForecasts()} />;
}
