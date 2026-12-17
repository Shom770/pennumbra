/**
 * Scores how a sunrise or sunset actually looked, from one camera image.
 * Kept free of other app imports so scripts/score-sky.mjs can run it directly.
 */
const DECISIONS_API = "https://generativelanguage.googleapis.com/v1beta/decisions";
export const SKY_MODEL = "gemini-decision-2";
/** Bump whenever a question, level or weight below changes. */
export const RUBRIC_VERSION = "1";

/** Yes/no questions an image must pass before its score means anything. */
const CHECKS = {
  skyVisible: "Is a large, unobstructed area of open sky visible in this camera image?",
  imageClear:
    "Is this a normal, readable camera image, rather than an error screen, a blank frame, or a view blocked by water, frost or glare on the lens?",
};

/** Each is rated 0-4; `weight` is how many of the 100 points it is worth. */
const CRITERIA = {
  extent: {
    weight: 35,
    instructions:
      "How much of the visible sky shows warm sunrise or sunset color (yellow, orange, red, pink or purple)? Judge only the sky, not buildings or street lights.",
    levels: [
      "None: the sky is entirely gray, white, blue or dark.",
      "A trace: a thin band or a few small patches.",
      "Some: roughly a quarter of the sky.",
      "A lot: roughly half of the sky.",
      "Most or all of the sky.",
    ],
  },
  saturation: {
    weight: 35,
    instructions:
      "How vivid is the most colorful part of the sky? Judge only the sky, not buildings or street lights.",
    levels: [
      "No warm color at all.",
      "Faint, washed-out tint.",
      "Soft but clearly visible color.",
      "Strong, rich color.",
      "Intense, glowing color.",
    ],
  },
  litClouds: {
    weight: 30,
    instructions: "How strongly are clouds in the sky lit up with warm sunrise or sunset color?",
    levels: [
      "No clouds, or no warm light on them.",
      "Slight color on a few cloud edges.",
      "Clear color on some clouds.",
      "Rich color and texture across many clouds.",
      "Dramatic color and texture across most of the sky.",
    ],
  },
};
const TOP_LEVEL = 4;

/** Buoys face every direction at once, and drift, so the model has to find the sunrise or sunset itself. */
const STRIP_NOTE =
  "The image is a strip of photos taken side by side in different directions from one ocean buoy. Some may be black or missing. Judge only the single photo that shows the sunrise or sunset best, as if it were the whole image.";

type CheckName = keyof typeof CHECKS;
type CriterionName = keyof typeof CRITERIA;

export interface SkyScore {
  /** 0-100, or null when the image can't be judged. */
  score: number | null;
  /** Probability that each check passes, 0-1. */
  checks: Record<CheckName, number>;
  /** Average level for each criterion, 0-4. */
  levels: Record<CriterionName, number>;
  inputTokens: number;
}

interface DecisionsResponse {
  answers?: Record<string, { noul?: number; score?: number }>;
  usage?: { total_input_tokens?: number };
  error?: { message?: string };
}

/** The model sees only the image: telling it the forecast could sway the score. */
export async function scoreSky(
  image: Uint8Array,
  mimeType: string,
  apiKey: string,
  { strip = false } = {},
): Promise<SkyScore> {
  const ask = (instructions: string) => (strip ? `${STRIP_NOTE} ${instructions}` : instructions);
  const questions = {
    ...Object.fromEntries(
      Object.entries(CHECKS).map(([name, instructions]) => [name, { type: "noul", instructions: ask(instructions) }]),
    ),
    ...Object.fromEntries(
      Object.entries(CRITERIA).map(([name, { instructions, levels }]) => [
        name,
        { type: "score", instructions: ask(instructions), criteria: levels },
      ]),
    ),
  };
  const response = await fetch(DECISIONS_API, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
    body: JSON.stringify({
      model: SKY_MODEL,
      input: [
        {
          type: "image",
          data: Buffer.from(image).toString("base64"),
          mime_type: mimeType,
          resolution: "high",
        },
      ],
      questions,
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(30_000),
  });
  const body = (await response.json().catch(() => ({}))) as DecisionsResponse;
  if (!response.ok) {
    throw new Error(`Gemini returned HTTP ${response.status}: ${body.error?.message ?? "no details"}`);
  }

  const answer = (name: string, field: "noul" | "score", max: number): number => {
    const value = body.answers?.[name]?.[field];
    if (typeof value !== "number" || !(value >= 0 && value <= max)) {
      throw new Error(`Gemini did not return a usable answer for ${name}.`);
    }
    return value;
  };
  const checks = Object.fromEntries(
    Object.keys(CHECKS).map((name) => [name, answer(name, "noul", 1)]),
  ) as SkyScore["checks"];
  const levels = Object.fromEntries(
    Object.keys(CRITERIA).map((name) => [name, answer(name, "score", TOP_LEVEL)]),
  ) as SkyScore["levels"];
  const usable = Object.values(checks).every((probability) => probability >= 0.5);
  const points = Object.entries(CRITERIA).reduce(
    (sum, [name, { weight }]) => sum + (weight * levels[name as CriterionName]) / TOP_LEVEL,
    0,
  );
  return {
    score: usable ? Math.round(points) : null,
    checks,
    levels,
    inputTokens: body.usage?.total_input_tokens ?? 0,
  };
}
