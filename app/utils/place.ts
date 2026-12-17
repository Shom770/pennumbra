/** A location the forecast can be shown for. Shared by the server and the browser. */
export interface Place {
  latitude: number;
  longitude: number;
  name: string;
  /** The name is only coordinates, because the link had none. */
  unnamed?: boolean;
}

export const PENN: Place = { latitude: 39.95, longitude: -75.19, name: "Penn campus" };

const MAX_NAME_LENGTH = 80;

/** Two decimals is about 1 km: finer than any model grid, and lets neighbors share a cache entry. */
export function roundCoordinate(value: number): number {
  return Math.round(value * 100) / 100;
}

export function isValidCoordinates(latitude: number, longitude: number): boolean {
  return Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180;
}

function coordinateLabel(latitude: number, longitude: number): string {
  const ns = latitude < 0 ? "S" : "N";
  const ew = longitude < 0 ? "W" : "E";
  return `${Math.abs(latitude).toFixed(2)}°${ns}, ${Math.abs(longitude).toFixed(2)}°${ew}`;
}

export function isPenn(place: Place): boolean {
  return place.latitude === PENN.latitude && place.longitude === PENN.longitude;
}

type Query = Record<string, string | string[] | undefined>;

/** Reads a place from the page URL; anything missing or malformed means Penn. */
export function placeFromQuery(query: Query): Place {
  const text = (key: string) => {
    const value = query[key];
    return typeof value === "string" ? value.trim() : "";
  };
  if (!text("lat") || !text("lon")) return PENN;
  const latitude = roundCoordinate(Number(text("lat")));
  const longitude = roundCoordinate(Number(text("lon")));
  if (!isValidCoordinates(latitude, longitude)) return PENN;
  const name = text("name").slice(0, MAX_NAME_LENGTH);
  return name ? { latitude, longitude, name } : { latitude, longitude, name: coordinateLabel(latitude, longitude), unnamed: true };
}

/** Leave `name` out for a device location: a shared link shouldn't say "your location". */
export function placeHref({ latitude, longitude, name }: Omit<Place, "name"> & { name?: string }): string {
  const params = new URLSearchParams({
    lat: String(roundCoordinate(latitude)),
    lon: String(roundCoordinate(longitude)),
  });
  if (name) params.set("name", name);
  return `/?${params}`;
}
