// Distance and travel time. A user's location is the centre of their city
// (the test profile only gives a city), a restaurant's is its lat/lng from the dataset.

export const CITY_CENTRES: Record<string, { lat: number; lng: number }> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
  Pune: { lat: 18.5204, lng: 73.8567 },
};

export const CITIES = Object.keys(CITY_CENTRES);

/** Accepts "bangalore", "bengaluru ", "BOMBAY" and returns the dataset's city name, or null. */
export function normaliseCity(input: string): string | null {
  const s = input.trim().toLowerCase();
  const aliases: Record<string, string> = {
    bangalore: "Bengaluru",
    bombay: "Mumbai",
    "new delhi": "Delhi",
    madras: "Chennai",
  };
  if (aliases[s]) return aliases[s];
  return CITIES.find((c) => c.toLowerCase() === s) ?? null;
}

/** Straight-line distance in km (haversine formula). */
export function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** A rider averages 30 km/h in city traffic: 2 minutes per km. */
export const MINUTES_PER_KM = 2;

export function travelMinutes(km: number): number {
  return Math.ceil(km * MINUTES_PER_KM);
}
