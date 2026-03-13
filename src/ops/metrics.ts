export type Metrics = {
  incr: (name: string, by?: number) => void;
  timing: (name: string, ms: number) => void;
};

export function createNoopMetrics(): Metrics {
  return {
    incr: () => {},
    timing: () => {},
  };
}

