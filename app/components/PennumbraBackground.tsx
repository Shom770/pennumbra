import { PENN } from "../utils/place";
import { getSkylines } from "../utils/skyline";
import { PennumbraSky } from "./LandingPage";

interface PennumbraBackgroundProps {
  mode?: "sunset" | "sunrise";
}

/** Shared atmospheric scene: sky, stars, clouds, sun, and Penn's skyline. */
export default async function PennumbraBackground({
  mode = "sunset",
}: PennumbraBackgroundProps) {
  return <PennumbraSky mode={mode} skylines={await getSkylines(PENN, {})} />;
}
