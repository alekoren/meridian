export interface MockCore {
  tick(seconds: number): void;
  traffic(): unknown;
  memory(): unknown;
  snapshot(): unknown;
  isOffline(): boolean;
  handle(req: { method?: string; path: string; query?: URLSearchParams | Record<string, string>; body?: string | null }): Promise<{ status: number; json?: unknown; raw?: string; networkError?: boolean }>;
  on(type: 'log' | 'tick' | 'restart', fn: (event: { level: string; message: string; time: number }) => void): () => void;
}
export const DEVICES: { ip: string; name: string }[];
export function createMockCore(options?: { seed?: number; connections?: number; restartMs?: number; speed?: number }): MockCore;
export function logPasses(level: string, min: string): boolean;
export function formatLog(e: { level: string; message: string; time: number }, structured: boolean): unknown;
