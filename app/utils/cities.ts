import { PENN } from "./place";

export interface TrackedCity {
  /** Stored with every record: never rename one that has data. */
  key: string;
  name: string;
  latitude: number;
  longitude: number;
  /** Airport whose weather reports stand in for what the sky really did. Null far out at sea. */
  station: string | null;
  /** Inside the GOES-East contiguous US scan, so satellite cloud layers exist. */
  goes: boolean;
  /** NOAA weather buoy with cameras here, so the sky itself can be checked. */
  buoy?: string;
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
  // Saved only to test the formula against buoy photos. It is the same formula everywhere.
  { key: "buoy-new-york", name: "New York Harbor buoy", latitude: 40.368, longitude: -73.701, station: null, goes: true, buoy: "44065" },
  { key: "buoy-boston", name: "Boston buoy", latitude: 42.346, longitude: -70.651, station: null, goes: true, buoy: "44013" },
  { key: "buoy-charleston", name: "Charleston buoy", latitude: 32.502, longitude: -79.099, station: null, goes: true, buoy: "41004" },
  { key: "buoy-galveston", name: "Galveston buoy", latitude: 29.235, longitude: -94.41, station: null, goes: true, buoy: "42035" },
  { key: "buoy-monterey", name: "Monterey buoy", latitude: 36.787, longitude: -122.408, station: null, goes: true, buoy: "46042" },
  { key: "buoy-santa-rosa", name: "Santa Rosa Island buoy", latitude: 33.657, longitude: -120.227, station: null, goes: true, buoy: "46069" },
];
