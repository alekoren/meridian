let n = 0;
/** crypto.randomUUID needs a secure context; routers serve plain http. */
export const uid = () => `${Date.now().toString(36)}${(n++).toString(36)}${Math.random().toString(36).slice(2, 8)}`;
/** Object keyed by names from the core. It has no prototype: a group may well be called "constructor". */
export const dict = <T>(...from: Record<string, T>[]): Record<string, T> => Object.assign(Object.create(null) as Record<string, T>, ...from);
