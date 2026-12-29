import { RU } from './demo';
import { DEVICES } from '../../mock/data.mjs';
import { type CoverRow, type DayRow, dayKey, dayStart, type HourRow, hourStart, importHistory, queryHistory } from '@/stores/history';

/** Invented past for the demo build, so the charts have something to show. [site, group, node, rule, down MB per day, up share] */
const SITES: [string, string, string, string, number, number][] = [
  ['vidriver.example', '🎬 Streaming', '🇩🇪 Frankfurt 01 · Aurora', 'RuleSet,streaming', 2600, 0.012], ['filmbox.example', '🎬 Streaming', '🇩🇪 Frankfurt 01 · Aurora', 'RuleSet,streaming', 1900, 0.01],
  ['questhub.example', '🎮 Gaming', 'DIRECT', 'RuleSet,gaming', 900, 0.03], ['arena.example', '🎮 Gaming', 'DIRECT', 'RuleSet,gaming', 120, 0.6], ['photoloop.example', '🚀 Proxy', '🇫🇮 Helsinki 03 · Aurora', 'GeoSite,social', 480, 0.12],
  ['chatpigeon.example', '💬 Messengers', '🇩🇪 Frankfurt 01 · Aurora', 'RuleSet,messengers', 310, 0.55], ['codebarn.example', '🚀 Proxy', '🇫🇮 Helsinki 03 · Aurora', 'RuleSet,developer', 260, 0.2], ['thinkbot.example', '🤖 AI', '🇨🇦 Toronto 06 · Aurora', 'RuleSet,ai', 45, 0.4],
  ['daily-herald.example', '🇪🇺 Europe', '🇩🇪 Frankfurt 01 · Aurora', 'DomainSuffix,daily-herald.example', 70, 0.05], ['openpedia.example', 'DIRECT', 'DIRECT', 'DomainSuffix,openpedia.example', 35, 0.04],
];
const DAY = [0.25, 0.1, 0.05, 0.03, 0.03, 0.06, 0.2, 0.5, 0.6, 0.55, 0.5, 0.55, 0.7, 0.65, 0.6, 0.65, 0.8, 1, 1.3, 1.7, 2, 1.9, 1.3, 0.6];
export async function seedDemoHistory(now = Date.now()) {
  if ((await queryHistory(dayStart(now, -40), now)).cover.some((c) => c.backend === 'demo' && c.hour < dayStart(now))) return;
  let s = 7; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const devices = DEVICES.slice(0, RU.length).map((d) => ({ ip: d.ip, w: 0.2 + rnd() ** 2 * 2.4 })); const total = DAY.reduce((a, b) => a + b);
  const days: DayRow[] = []; const hours: HourRow[] = []; const cover: CoverRow[] = [];
  for (let back = 29; back >= 0; back--) {
    const start = dayStart(now, -back); const end = back ? dayStart(now, 1 - back) : hourStart(now); const busy = [0, 6].includes(new Date(start).getDay()) ? 1.5 : 1;
    const gap = back % 9 === 4 ? 9 : -1; let share = 0; const slots: [number, number][] = [];
    for (let h = start; h < end; h += 3600e3) { const at = new Date(h).getHours(); if (gap > 0 && at < gap) continue; const w = DAY[at]! * (0.7 + rnd() * 0.6); share += w; slots.push([h, w]); cover.push({ backend: 'demo', hour: h, secs: 3600 }); }
    if (!share) continue;
    for (const d of devices) {
      let up = 0; let down = 0;
      for (const [site, group, node, rule, mb, ratio] of SITES) {
        if (rnd() < 0.45) continue;
        const v = Math.round(((mb * 1e6 * d.w * busy * (0.3 + rnd())) / devices.length) * (share / total)); const u = Math.round(v * ratio);
        days.push({ backend: 'demo', day: dayKey(start), device: d.ip, site, node, group, rule, up: u, down: v }); up += u; down += v;
      }
      for (const [h, w] of slots) hours.push({ backend: 'demo', hour: h, device: d.ip, up: Math.round((up * w) / share), down: Math.round((down * w) / share) });
    }
  }
  await importHistory({ days, hours, cover });
}
