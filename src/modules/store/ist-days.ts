import { BadRequestException } from '@nestjs/common';

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** "2026-12-03" (an India calendar day) → the UTC instant that day starts. */
export function istDayStart(day: string): Date {
  return new Date(Date.parse(`${day}T00:00:00Z`) - IST_OFFSET_MS);
}

/** Inclusive India-time day range → [gte, lt) in UTC. Either end may be missing. */
export function istRange(from?: string, to?: string, maxDays?: number): { gte?: Date; lt?: Date } | undefined {
  if (!from && !to) return undefined;
  const gte = from ? istDayStart(from) : undefined;
  const lt = to ? new Date(istDayStart(to).getTime() + DAY_MS) : undefined;
  if (gte && lt && gte >= lt) throw new BadRequestException('The start date must be on or before the end date');
  if (maxDays && gte && lt && (lt.getTime() - gte.getTime()) / DAY_MS > maxDays) {
    throw new BadRequestException(`Choose a range of up to ${maxDays} days`);
  }
  return { ...(gte && { gte }), ...(lt && { lt }) };
}

/** Today's India date as "YYYY-MM-DD". */
export function istToday(now = new Date()): string {
  return new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}
