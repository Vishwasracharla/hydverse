/** Times of day and weather. In a room the host's choice applies to everyone. */
export const TIMES = { dawn: 'Early morning', morning: 'Morning', noon: 'Midday', afternoon: 'Golden hour', sunset: 'Sunset', dusk: 'Blue hour', night: 'Night', midnight: 'Midnight' } as const;
export type TimeOfDay = keyof typeof TIMES;
export const WEATHERS = { clear: 'Clear', cloudy: 'Partly cloudy', overcast: 'Overcast', rain: 'Light rain', storm: 'Heavy rain', mist: 'Mist' } as const;
export type Weather = keyof typeof WEATHERS;

export interface SkyChoice {
  time: TimeOfDay;
  weather: Weather;
}
export function cleanSky(value: unknown): SkyChoice | null {
  const { time, weather } = (typeof value === 'object' && value ? value : {}) as Record<string, unknown>;
  const known = (all: object, v: unknown) => typeof v === 'string' && Object.hasOwn(all, v);
  return known(TIMES, time) && known(WEATHERS, weather) ? { time: time as TimeOfDay, weather: weather as Weather } : null;
}
