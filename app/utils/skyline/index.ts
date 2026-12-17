import "server-only";
import { isPenn, type Place } from "../place";
import { areaScene } from "./area";
import penn from "./penn.json";
import { sunBearing } from "./sun";
import type { SkylineScene, SkylineScenes } from "./types";

type Mode = "sunset" | "sunrise";
const PENN = penn as unknown as Record<Mode, Record<string, SkylineScene>>;

/** Nearest prepared bearing: they are 2 degrees apart, so the sun is drawn within 1 degree of where it is. */
function pennScene(mode: Mode, bearing: number): SkylineScene {
  const options = Object.keys(PENN[mode]).map(Number);
  return PENN[mode][options.reduce((a, b) => (Math.abs(b - bearing) < Math.abs(a - bearing) ? b : a))];
}

export async function getSkylines(place: Place, times: Partial<Record<Mode, string | null>>): Promise<SkylineScenes> {
  const load = async (mode: Mode) => {
    const at = times[mode];
    const bearing = at ? sunBearing(new Date(at), place.latitude, place.longitude) : mode === "sunset" ? 270 : 90;
    return isPenn(place) ? pennScene(mode, bearing) : areaScene(place, bearing);
  };
  const [sunset, sunrise] = await Promise.all([load("sunset"), load("sunrise")]);
  return { sunset, sunrise };
}
