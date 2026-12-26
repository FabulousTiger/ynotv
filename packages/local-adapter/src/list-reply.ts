/** Also the marker by which a sync recognises this failure, however it was wrapped on the way. */
export const UNEXPECTED_REPLY = 'Unexpected reply from the provider';

/** `incomplete`: rows are known to be missing, so nothing may be deleted for not being listed. */
export type ListReply<T> = T[] & { incomplete?: boolean };

export function markIncomplete<T>(rows: T[], incomplete: boolean | undefined): ListReply<T> {
  return incomplete ? Object.assign(rows, { incomplete: true }) : rows;
}

export function isUsableId(id: unknown): boolean {
  return typeof id === 'string' ? id.trim() !== '' : Number.isFinite(id);
}

/**
 * The rows with a usable ID, marked incomplete when others were dropped. Throws when none has
 * one (an envelope, an error page): mapped, it would become a fake item that replaces every real one.
 */
export function usableRows<T>(rows: T[], idField: keyof T & string, valid: (row: T) => boolean = () => true): ListReply<T> {
  const seen = new Set<string>();
  const usable = rows.filter(row => {
    if (!isUsableId(row?.[idField]) || !valid(row)) return false;
    const id = String(row[idField]).trim();
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  if (rows.length > 0 && usable.length === 0) {
    throw new Error(`${UNEXPECTED_REPLY}: no entry has a ${idField}`);
  }
  return markIncomplete(usable, usable.length < rows.length);
}
