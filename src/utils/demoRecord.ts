/**
 * The single demo-record predicate. Dependency-free on purpose so both the storage layer (deletion) and the
 * dataset filters (display) can import it without a circular dependency.
 *
 * A record is DEMO only when it is explicitly flagged `isDemo === true` (strict boolean). A missing flag,
 * false, null, 'true', 1 or any other value is REAL and is never classified, hidden or deleted as demo.
 */
export const isDemoRecord = (r: { isDemo?: unknown } | null | undefined): boolean => !!r && r.isDemo === true;
