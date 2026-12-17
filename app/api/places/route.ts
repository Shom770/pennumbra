import { NextRequest, NextResponse } from "next/server";

const GEOCODING_API = "https://geocoding-api.open-meteo.com/v1/search";

interface GeocodingResponse {
  results?: Array<{
    id: number;
    name: string;
    latitude: number;
    longitude: number;
    admin1?: string;
    country?: string;
    country_code?: string;
  }>;
}

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams.get("q")?.trim() ?? "";
  if (query.length < 2 || query.length > 80) {
    return NextResponse.json({ error: "Search with 2 to 80 characters." }, { status: 400 });
  }

  const url = new URL(GEOCODING_API);
  url.search = new URLSearchParams({ name: query, count: "6", language: "en" }).toString();
  try {
    const response = await fetch(url, { next: { revalidate: 86400 } });
    if (!response.ok) throw new Error(`Geocoding provider returned HTTP ${response.status}.`);
    const { results = [] } = (await response.json()) as GeocodingResponse;
    const places = results.map((result) => {
      // "Austin, Texas" tells US cities apart better than "Austin, United States".
      const area = result.country_code === "US" ? result.admin1 : result.country;
      return {
        id: result.id,
        name: area && area !== result.name ? `${result.name}, ${area}` : result.name,
        detail: [result.admin1, result.country].filter(Boolean).join(", "),
        latitude: result.latitude,
        longitude: result.longitude,
      };
    });
    return NextResponse.json(
      { places },
      { headers: { "Cache-Control": "public, s-maxage=86400" } },
    );
  } catch (error) {
    console.error("Place search failed", error);
    return NextResponse.json({ error: "Place search failed." }, { status: 502 });
  }
}
