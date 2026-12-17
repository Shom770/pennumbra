import { PENN } from "./place";

export interface TrackedCity {
  /** Stored with every record: never rename one that has data. */
  key: string;
  name: string;
  latitude: number;
  longitude: number;
  /** Airport whose weather reports stand in for what the sky really did. */
  station: string;
  /** Inside the GOES-East contiguous US scan, so satellite cloud layers exist. */
  goes: boolean;
}

/** Places whose forecasts are saved every hour and checked after the event. */
export const TRACKED_CITIES: TrackedCity[] = [
  { key: "penn", ...PENN, station: "KPHL", goes: true },
  { key: "cupertino", name: "Cupertino", latitude: 37.32, longitude: -122.03, station: "KSJC", goes: true },
  { key: "los-angeles", name: "Los Angeles", latitude: 34.05, longitude: -118.24, station: "KLAX", goes: true },
  { key: "washington-dc", name: "Washington, DC", latitude: 38.9, longitude: -77.04, station: "KDCA", goes: true },
  { key: "new-york", name: "New York", latitude: 40.71, longitude: -74.01, station: "KLGA", goes: true },
  { key: "london", name: "London", latitude: 51.51, longitude: -0.13, station: "EGLC", goes: false },
  { key: "tokyo", name: "Tokyo", latitude: 35.69, longitude: 139.69, station: "RJTT", goes: false },
  { key: "beijing", name: "Beijing", latitude: 39.91, longitude: 116.4, station: "ZBAA", goes: false },
];

const SAME_SKY_KM = 25;

/** The tracked city close enough to share a sky with these coordinates, if any. */
export function trackedCityNear(latitude: number, longitude: number): TrackedCity | null {
  const kmPerDegree = 111;
  const distance = (city: TrackedCity) =>
    Math.hypot(
      (city.latitude - latitude) * kmPerDegree,
      (city.longitude - longitude) * kmPerDegree * Math.cos((latitude * Math.PI) / 180),
    );
  return TRACKED_CITIES.find((city) => distance(city) <= SAME_SKY_KM) ?? null;
}
