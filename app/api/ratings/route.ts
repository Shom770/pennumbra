import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { TRACKED_CITIES, trackedCityNear } from "../../utils/cities";
import { isMongoConfigured } from "../../utils/mongodb";
import { nextEventToRate, RATINGS, saveRating, type Rating } from "../../utils/ratings";

const RATER_COOKIE = "pn-rater";
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

async function currentRater(): Promise<string | undefined> {
  const value = (await cookies()).get(RATER_COOKIE)?.value;
  return value && UUID.test(value) ? value : undefined;
}

/** The event to ask about near `lat`/`lon`, or null. Never includes the score, so it can't sway the answer. */
export async function GET(request: NextRequest) {
  const headers = { "Cache-Control": "private, no-store" };
  const { searchParams } = request.nextUrl;
  const city = trackedCityNear(Number(searchParams.get("lat") ?? NaN), Number(searchParams.get("lon") ?? NaN));
  if (!city || !isMongoConfigured()) return NextResponse.json({ event: null }, { headers });

  try {
    const event = await nextEventToRate(city.key, await currentRater());
    return NextResponse.json(
      {
        event: event && {
          placeKey: city.key,
          placeName: city.name,
          mode: event.mode,
          eventDate: event.eventDate,
          timezone: event.timezone,
        },
      },
      { headers },
    );
  } catch (error) {
    console.error("Could not look up an event to rate", error);
    return NextResponse.json({ error: "Ratings are unavailable." }, { status: 502, headers });
  }
}

export async function POST(request: Request) {
  if (!isMongoConfigured()) {
    return NextResponse.json({ error: "Ratings are not configured yet." }, { status: 503 });
  }
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const city = TRACKED_CITIES.find((item) => item.key === body?.placeKey);
  const mode = body?.mode;
  const eventDate = body?.eventDate;
  const rating = RATINGS.find((item) => item === body?.rating) as Rating | undefined;
  if (!city || (mode !== "sunrise" && mode !== "sunset") || typeof eventDate !== "string" || !rating) {
    return NextResponse.json({ error: "Invalid rating." }, { status: 400 });
  }

  try {
    const raterId = (await currentRater()) ?? crypto.randomUUID();
    const predictedScore = await saveRating({ placeKey: city.key, mode, eventDate }, rating, raterId);
    if (predictedScore === null) {
      return NextResponse.json({ error: "That event can't be rated anymore." }, { status: 409 });
    }
    (await cookies()).set(RATER_COOKIE, raterId, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      maxAge: 365 * 24 * 60 * 60,
      path: "/",
    });
    return NextResponse.json({ predictedScore }, { status: 201 });
  } catch (error) {
    console.error("Could not save a rating", error);
    return NextResponse.json({ error: "The rating could not be saved." }, { status: 502 });
  }
}
