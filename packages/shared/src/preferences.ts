const ids = (v: unknown) => Array.isArray(v) && v.every((x) => Number.isSafeInteger(x) && x > 0);
export function trackedPreference(k: string) {
  return /^(navigation\.v1|nav\.favorites|priorities\.\d{4}-\d\d-\d\d|week\.goals\.\d{4}-\d\d-\d\d|areas\.capacity\.\d{4}-\d\d-\d\d|portfolio\.order|planning\.estimates|templates\.v1|watch\.v1|desk\.views)$/.test(
    k,
  );
}
export function validPreference(k: string, v: any) {
  if (!trackedPreference(k) || !v || typeof v !== "object") return false;
  const paths = (list: unknown) =>
    Array.isArray(list) && list.every((item) => typeof item === "string" && /^\/[a-z0-9/?=&-]*$/i.test(item));
  if (k === "navigation.v1")
    return (
      Array.isArray(v.order) &&
      v.order.every((id: unknown) => typeof id === "string" && /^[a-z]+$/.test(id)) &&
      paths(v.hidden)
    );
  if (k === "nav.favorites") return paths(v);
  if (k.startsWith("areas.")) return typeof v.fixed === "string" && typeof v.rest === "string";
  if (k === "planning.estimates")
    return (
      !Array.isArray(v) &&
      Object.entries(v).every(([i, x]) => /^\d+$/.test(i) && typeof x === "number" && x >= 0)
    );
  if (k === "watch.v1")
    return (
      Number.isInteger(v.days) &&
      v.days > 0 &&
      v.days <= 365 &&
      ["practice", "trials"].every((s) => v[s] === undefined || typeof v[s] === "boolean") &&
      ["blocked", "deadlines", "decisions", "stalled"].every((s) => typeof v[s] === "boolean")
    );
  if (k === "templates.v1")
    return (
      Array.isArray(v) &&
      v.every(
        (t) =>
          t && Number.isSafeInteger(t.id) && typeof t.title === "string" && typeof t.createdAt === "string",
      )
    );
  if (k === "desk.views")
    return (
      Array.isArray(v) &&
      v.every(
        (t) =>
          t &&
          typeof t.name === "string" &&
          typeof t.filter === "string" &&
          typeof t.sort === "string" &&
          typeof t.group === "boolean",
      )
    );
  return ids(v);
}
