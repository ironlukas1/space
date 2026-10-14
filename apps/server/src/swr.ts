export function swr<T>(fn: () => Promise<T>, freshMs: number) {
  let value: T | undefined;
  let at = 0;
  let pending: Promise<T> | null = null;
  const refresh = () =>
    (pending ??= fn()
      .then((v) => {
        value = v;
        at = Date.now();
        return v;
      })
      .finally(() => {
        pending = null;
      }));
  const get = async (): Promise<T> => {
    if (value === undefined) return refresh();
    if (Date.now() - at > freshMs) refresh().catch(() => {});
    return value;
  };
  return Object.assign(get, { invalidate: () => (at = 0) });
}
