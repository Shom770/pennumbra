/**
 * Draws the skyline of every city in app/utils/skyline/landmarks.ts ahead of time, so those
 * pages need no map requests. Writes app/utils/skyline/cities.json.
 *
 *   npm run bake-skylines
 */
import { writeFile } from "node:fs/promises";
import { registerHooks } from "node:module";

// Lets Node run the app's TypeScript directly: "server-only" is a Next.js guard, and imports have no extension.
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "server-only") return { url: "data:text/javascript,", shortCircuit: true };
    const local = specifier.startsWith(".") && context.parentURL?.includes("/app/") && !/\.\w+$/.test(specifier);
    return next(local ? `${specifier}.ts` : specifier, context);
  },
});
const { buildScene } = await import("../app/utils/skyline/area.ts");
const { CITIES } = await import("../app/utils/skyline/landmarks.ts");

const scenes = {};
for (const { name, focus: [latitude, longitude] } of CITIES) {
  scenes[name] = await buildScene({ latitude, longitude, name });
  console.log(name, `${Math.round(JSON.stringify(scenes[name]).length / 1024)} KB`);
}
await writeFile(new URL("../app/utils/skyline/cities.json", import.meta.url), JSON.stringify(scenes));
