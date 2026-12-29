import { afterEach, expect, it } from 'vitest';
import { api, setTransport } from '@/api/client';
import { defaultSettings, useSettings } from '@/stores/settings';

afterEach(() => { setTransport(null); useSettings.setState(defaultSettings); });
it('view-only lets reads through and stops every write', async () => {
  const sent: string[] = [];
  setTransport({ request: async <T,>(m: string, p: string) => { sent.push(`${m} ${p}`); return undefined as T; }, stream: () => () => {}, dispose() {} });
  useSettings.setState({ viewOnly: true });
  await api.configs(); await api.delay('n', 'http://x', 1);
  for (const f of [() => api.patchConfigs({ mode: 'direct' }), () => api.select('g', 'n'), () => api.unfix('g'), () => api.closeAllConnections(), () => api.updateProvider('p'), () => api.restart()]) await expect(f()).rejects.toMatchObject({ kind: 'aborted' });
  expect(sent.map((x) => x.split(' ')[0])).toEqual(['GET', 'GET']);
  useSettings.setState({ viewOnly: false }); await api.restart(); expect(sent.at(-1)).toBe('POST /restart');
});
