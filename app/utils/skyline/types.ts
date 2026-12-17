/** One thing in the skyline, far to near. `t` is nearness: 0 far, 1 near. */
export type SkylineLayer =
  | { t: number; d: string }
  | { t: number; id: string; hero?: boolean; rim: string; faces: Array<[path: string, light: number]> };

/** Drawn in a 1440 x 400 box whose centre line is the sun's bearing. */
export interface SkylineScene {
  layers: SkylineLayer[];
  ridge?: string;
}

export type SkylineScenes = Partial<Record<"sunset" | "sunrise", SkylineScene>>;
