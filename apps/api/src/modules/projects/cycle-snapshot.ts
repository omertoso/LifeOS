export function readCycleSnapshot(raw: string | null): { opening?: unknown; closing: unknown[] | null; corrections?: unknown[] } {
  if (!raw) return { closing:null };
  try {
    const value = JSON.parse(raw);
    if (Array.isArray(value)) return {closing:value};
    if (value && typeof value === "object")
      return {opening:value.opening,closing:Array.isArray(value.closing)?value.closing:null,
        corrections:Array.isArray(value.corrections)?value.corrections:undefined};
  } catch {
    // A legacy or malformed snapshot must not prevent the project from opening.
  }
  return {closing:null};
}
