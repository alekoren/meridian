let n = 0;
/** crypto.randomUUID needs a secure context; routers serve plain http. */
export const uid = () => `${Date.now().toString(36)}${(n++).toString(36)}${Math.random().toString(36).slice(2, 8)}`;
