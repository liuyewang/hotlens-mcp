import { z } from "zod";

const captureTime = z.string().datetime({ offset: true }).refine(value => Date.parse(value) <= Date.now());

export function validCaptureTime(value: unknown): string | null {
  return captureTime.safeParse(value).data ?? null;
}
