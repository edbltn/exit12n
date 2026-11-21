// Query-gated startup timing.  Normal visits allocate no observer and make no
// marks; ?profile=1 exposes its JSON on window.__x12profile.
export type StartupProfile = { measures: Record<string, number>; longTaskMs: number; resources: { name: string; duration: number; transferSize: number }[] };

export const profileEnabled = (search: string) => new URLSearchParams(search).get("profile") === "1";

export function startupProfile(search = location.search) {
  if (!profileEnabled(search) || typeof performance === "undefined") return { time: async <T>(_name: string, work: Promise<T>) => work, timeSync: <T>(_name: string, work: () => T) => work(), mark: (_name: string) => {}, snapshot: (): StartupProfile | null => null };
  const began = performance.now(), measures: Record<string, number> = {}, longTasks: PerformanceEntry[] = [];
  const observer = typeof PerformanceObserver === "undefined" ? null : new PerformanceObserver((list) => longTasks.push(...list.getEntries()));
  try { observer?.observe({ type: "longtask", buffered: true }); } catch { /* unsupported browser */ }
  const mark = (name: string) => performance.mark(`x12:${name}`);
  const time = async <T>(name: string, work: Promise<T>): Promise<T> => {
    const start = performance.now();
    try { return await work; } finally { measures[name] = performance.now() - start; mark(name); }
  };
  const timeSync = <T>(name: string, work: () => T): T => {
    const start = performance.now();
    try { return work(); } finally { measures[name] = performance.now() - start; mark(name); }
  };
  const snapshot = (): StartupProfile => ({
    measures: { "bundle-evaluated": performance.now() - began, ...measures },
    longTaskMs: longTasks.reduce((sum, entry) => sum + entry.duration, 0),
    resources: performance.getEntriesByType("resource").map((entry) => {
      const resource = entry as PerformanceResourceTiming;
      return { name: resource.name, duration: resource.duration, transferSize: resource.transferSize };
    }),
  });
  return { time, timeSync, mark, snapshot };
}
