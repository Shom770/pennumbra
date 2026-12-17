# pennumbra
#### Try it [here](https://pennumbra.vercel.app) (pennumbra.vercel.app)!

---
<img width="1512" height="825" alt="Screenshot 2026-09-05 at 7 28 25 AM" src="https://github.com/user-attachments/assets/ac48dd57-de69-4a58-9d6f-085bbcb27510" />

A sunset and sunrise forecast for Penn Students, plus a few vantage points on & near Penn Campus, sourced by Penn students, to watch dusk/dawn from!

The app uses raw atmospheric data (the HRRR & NAM 3K numeric weather models) to generate a 1-100 score of the sunrise or sunset over campus. As someone who's a HUGE fan of sunrises/sunsets & also someone who's into meteorology, I'll always look up in the sky and come up with my own "best guess" of how good the sunrise/sunset will be - but now, with pennumbra, the open-sourced formula (that I'll keep adjusting, of course, and eventually build a simple neural network for) weighs every atmospheric factor accordingly.

## What it does

**Forecast.** The landing page scores the next sunset (or sunrise, it just picks whichever comes
first, and you can toggle) from four atmospheric inputs:

| Input | Weight | Why |
| --- | --- | --- |
| High cloud cover | 35% | High clouds are usually what capture the scattered sunlight. The best coverage is somewhere around 40-50% |
| Low cloud cover | 25% | Low clouds can block the sun before reaching any high clouds, reducing scattering. Penalized, but future iterations of this formula would also factor in how sometimes low cloud cover can lead to explosive colors. |
| Aerosol optical depth | 20% | Haze scatters out the reds before they arrive |
| Relative humidity | 20% | Damp air mutes color |

The score is computed twice, against two independent NOAA models (HRRR and NAM, aliased in
the UI as the *alpha* and *beta* models for simplicity purposes so as to not confuse the user). How far apart those two land becomes the confidence
rating. The final score maps to a tier (BUST / DUD / MEH / GREAT / BANGER), just so users find it easier to parse the number.

**Vantage points.** A list of places around campus & West Philly to actually watch from, tagged with a photo of the view & some characteristics (the view, whether it's for sunrise/sunset/both, and the crowdedness). For now, the vantage points are stored in a MongoDB database that the app reads.

**Submissions.** Anyone can add a spot through a form with a drag-and-drop photo upload (live
preview, type and size validation, replace/remove). The submission gets added to the MongoDB database, and processed into the vantage points document. 

**Checking the forecast.** Nothing here changes the formula; it collects what's needed to judge it.

- An hourly job (`vercel.json`, Vercel Schedules) saves the forecast for Penn, seven other cities and six NOAA weather buoys (`app/utils/cities.ts`) to the `predictions` collection, once per model run.
- After each sunrise or sunset, the same job saves the real weather to `observations`: the nearest airport report, plus GOES-19 satellite cloud layers for US places. Buoys get the satellite only.
- The buoys carry cameras, and their photos are public domain. Gemini Decision 2 scores the one nearest each sunrise or sunset out of 100 (`app/utils/skyScore.ts`) without seeing the forecast. The score goes to `skyScores` next to the prediction; the image is not kept. Photos are hourly, so events with none close enough are skipped (`app/utils/cameras.ts`). It needs `GEMINI_API_KEY`.

To try the camera rubric on your own photos, run `npm run score-sky -- photo.jpg`.

If you change how scores are calculated, bump `FORMULA_VERSION` in `app/utils/forecast.ts`.

## Skyline
The background shows real OpenStreetMap buildings from whichever spot and direction looks most recognizable, and is the same for sunrise and sunset.
- Penn (`app/utils/skyline/penn.json`) and 14 big cities (`cities.json`) are drawn ahead of time. To add a city or a landmark, edit `landmarks.ts` and run `npm run bake-skylines`.
- Everywhere else is drawn on the first visit and cached for 30 days (`area.ts`). Small towns are drawn up to 2.2 times taller than life, with pitched roofs added to houses, because the map has no roof shapes.

## Running locally
1. Clone the repository
2. Run `npm install` to download all the dependencies.
3. Set up .env with your own MongoDB credentials (if you want to host it yourself)
4. Run `npm run dev`

## API

| Endpoint | Method | Description |
| --- | --- | --- |
| `/api/forecast?lat=&lon=&mode=` | GET | Scored forecast for a location. `mode` is `sunset` or `sunrise`; coordinates default to Penn's campus. Uses HRRR + RRFS where they have coverage and GFS + ECMWF everywhere else. `status` is `no-event` when the sun won't rise/set there soon. Cached for 15 min |
| `/api/places?q=` | GET | City search for the location picker, via Open-Meteo geocoding |
| `/api/spots` | POST | Accepts the submission form as `multipart/form-data`. Validates every field & writes the photo to GridFS and the document to the spots collection |
| `/api/spots/[id]/picture` | GET | Streams a spot's photo out of GridFS with a long immutable cache header |

## Notes

- Submissions are written with `status: "published"`, so they go live immediately. The read
  query in `app/utils/submissions.ts` still filters on that field, so setting new submissions
  back to `"pending"` in `saveSpotSubmission` is all it takes to reinstate a review gate. In the future, I'll add an admin page where submissions can be approved beforehand.
- Forecast responses are cached for 15 minutes, and an open page refreshes itself on the same schedule. The weather models publish a new shared run every 6 hours.
- The vantage list renders per request (`dynamic = "force-dynamic"`) so a new submission shows
  up without a rebuild.

## Built with

Next.js 16 (App Router) · React 19 · TypeScript · Tailwind CSS v4 · MongoDB with GridFS ·
Open-Meteo (NOAA HRRR and NAM models, plus the air quality API for aerosols)
