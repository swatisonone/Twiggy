// "Right now" for a user: the meal time in India and the weather in their city.
// Genie uses it to make suggestions that fit the moment (bonus feature).
// It only shapes suggestions. Diet, allergen and confirmation rules never read it.

import { CITY_CENTRES } from "./geo";

export type MealTime = "breakfast" | "lunch" | "snack time" | "dinner" | "late night";

/** The hour (0 to 23) in India, whatever time zone the server runs in. */
export function hourInIndia(now: Date = new Date()): number {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", hourCycle: "h23" }).format(now));
}

export function mealTime(hour: number): MealTime {
  if (hour >= 6 && hour < 11) return "breakfast";
  if (hour >= 11 && hour < 16) return "lunch";
  if (hour >= 16 && hour < 19) return "snack time";
  if (hour >= 19 && hour < 23) return "dinner";
  return "late night";
}

export type Weather = { temperature_c: number; feels: "cold" | "pleasant" | "warm" | "hot"; raining: boolean };

/** Turns the raw numbers into words. Rain is any precipitation or a WMO rain/drizzle/thunder code. */
export function describeWeather(temperature: number, precipitationMm: number, weatherCode: number): Weather {
  const rainCode = (weatherCode >= 51 && weatherCode <= 67) || (weatherCode >= 80 && weatherCode <= 82) || weatherCode >= 95;
  const feels = temperature < 18 ? "cold" : temperature < 27 ? "pleasant" : temperature < 33 ? "warm" : "hot";
  return { temperature_c: Math.round(temperature), feels, raining: precipitationMm > 0 || rainCode };
}

// The weather for a city is kept for 30 minutes, so a chat does not call the weather service
// on every message and the text given to Genie stays the same between calls.
const WEATHER_TTL_MS = 30 * 60 * 1000;
const weatherCache = new Map<string, { at: number; weather: Weather | null }>();

/** Current weather at the city centre from Open-Meteo (free, no key). Returns null if it cannot be fetched. */
export async function weatherIn(city: string): Promise<Weather | null> {
  const centre = CITY_CENTRES[city];
  if (!centre) return null;
  const cached = weatherCache.get(city);
  if (cached && Date.now() - cached.at < WEATHER_TTL_MS) return cached.weather;

  let weather: Weather | null = null;
  try {
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${centre.lat}&longitude=${centre.lng}` +
      `&current=temperature_2m,precipitation,weather_code`;
    const res = await fetch(url, { signal: AbortSignal.timeout(2500) }); // never hold up a chat for the weather
    if (res.ok) {
      const { current } = await res.json();
      if (typeof current?.temperature_2m === "number") {
        weather = describeWeather(current.temperature_2m, Number(current.precipitation) || 0, Number(current.weather_code) || 0);
      }
    }
  } catch {
    weather = null; // no weather is fine: Genie still knows the time of day
  }
  weatherCache.set(city, { at: Date.now(), weather });
  return weather;
}

export type Moment = { meal_time: MealTime; city: string; weather: Weather | null };

export async function momentFor(user: { city: string }): Promise<Moment> {
  return { meal_time: mealTime(hourInIndia()), city: user.city, weather: await weatherIn(user.city) };
}

/** "Dinner · 26°C, raining" */
export function momentLabel(m: Moment): string {
  const time = m.meal_time[0].toUpperCase() + m.meal_time.slice(1);
  if (!m.weather) return time;
  return `${time} · ${m.weather.temperature_c}°C${m.weather.raining ? ", raining" : ""}`;
}
