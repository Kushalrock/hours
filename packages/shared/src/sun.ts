// Approximate sunrise and sunset (within a few minutes), for night dimming on the ambient display.
// Standard sunrise equation; no network or location service needed beyond a rough position.

import type { DateStr } from "./types.ts";
import { fromDateStr } from "./time.ts";

const RAD = Math.PI / 180;

/** Sunrise and sunset in UTC minutes after midnight of `day`. Null during polar day or night. */
export function sunTimesUtc(day: DateStr, lat: number, lon: number): { sunrise: number; sunset: number } | null {
  const d = fromDateStr(day);
  const n = Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(2000, 0, 1, 12)) / 86_400_000);
  const jStar = n - lon / 360;
  const M = (((357.5291 + 0.98560028 * jStar) % 360) + 360) % 360;
  const C = 1.9148 * Math.sin(M * RAD) + 0.02 * Math.sin(2 * M * RAD) + 0.0003 * Math.sin(3 * M * RAD);
  const lambda = (M + C + 180 + 102.9372) % 360;
  const transit = -lon / 360 + 0.0053 * Math.sin(M * RAD) - 0.0069 * Math.sin(2 * lambda * RAD);
  const noon = 720 + 1440 * transit;
  const sinDec = Math.sin(lambda * RAD) * Math.sin(23.4397 * RAD);
  const cosDec = Math.cos(Math.asin(sinDec));
  const cosW = (Math.sin(-0.833 * RAD) - Math.sin(lat * RAD) * sinDec) / (Math.cos(lat * RAD) * cosDec);
  if (cosW < -1 || cosW > 1) return null;
  const w = Math.acos(cosW) / RAD;
  return { sunrise: noon - (w / 360) * 1440, sunset: noon + (w / 360) * 1440 };
}

/** Sunrise and sunset in local minutes after midnight, using the device's time zone for that day. */
export function sunTimesLocal(day: DateStr, lat: number, lon: number): { sunrise: number; sunset: number } | null {
  const t = sunTimesUtc(day, lat, lon);
  if (!t) return null;
  const d = fromDateStr(day);
  d.setHours(12);
  const offset = -d.getTimezoneOffset();
  return { sunrise: t.sunrise + offset, sunset: t.sunset + offset };
}

/** A rough longitude from the device's time zone offset, when no position is known. */
export function longitudeFromOffset(date = new Date()): number {
  return Math.max(-180, Math.min(180, -date.getTimezoneOffset() / 4));
}
