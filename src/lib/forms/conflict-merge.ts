/** Field-level merge used when another organizer saved the same record first. */
export type DraftValues = Record<string, unknown>;

function same(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
  }
  return a === b;
}

/** Fields whose values differ between the two versions, in form order. */
export function differingFields<T extends DraftValues>(left: T, right: T): (keyof T & string)[] {
  return (Object.keys(left) as (keyof T & string)[]).filter((key) => !same(left[key], right[key]));
}

/** The current record, with only the fields this editor changed (relative to `base`) laid on top. */
export function mergeDraft<T extends DraftValues>(base: T, mine: T, current: T): T {
  const merged: T = { ...current };
  for (const key of differingFields(base, mine)) merged[key] = mine[key];
  return merged;
}

/** Remove draft file selections whose files disappeared from the latest server state. */
export function keepAvailableFileSelections<T extends DraftValues>(draft: T, availableFileIds: ReadonlySet<string>): T {
  const next: DraftValues = { ...draft };
  for (const key of ["coverFileId", "html5FileId", "downloadFileId"] as const) {
    const fileId = next[key];
    if (typeof fileId === "string" && !availableFileIds.has(fileId)) next[key] = null;
  }
  if (Array.isArray(next["screenshotFileIds"])) {
    next["screenshotFileIds"] = next["screenshotFileIds"].filter(
      (fileId): fileId is string => typeof fileId === "string" && availableFileIds.has(fileId),
    );
  }
  return next as T;
}
