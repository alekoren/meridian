/**
 * Meridian mock core: a seeded, stateful simulation of the Mihomo API.
 *
 * Pure ES module with no imports and no Node or DOM APIs beyond timers, so the
 * same code runs in mock/server.mjs and in a browser demo:
 *
 *   const core = createMockCore({ seed: 7, connections: 80 })
 *   setInterval(() => core.tick(1), 1000)
 *   const res = await core.handle({ method: 'GET', path: '/proxies' })
 *   core.on('log', ({ level, message }) => ...)
 *   core.on('restart', ({ ms }) => ...)   // drop your sockets for `ms`
 *
 * Everything is invented. Hosts use reserved names (.example, .invalid, .lan),
 * addresses use documentation or private ranges only.
 *
 * Known simplifications: a PUT /configs payload applies top-level general
 * settings only (its proxies, groups and rules are ignored), and rule types
 * that need process, ASN or regex data never match.
 */

/** @typedef {{status:number, json?:any, raw?:string, contentType?:string, networkError?:boolean}} MockResponse */
/** @typedef {{method?:string, path:string, query?:Record<string,string>|URLSearchParams, body?:string|null}} MockRequest */

export const DEFAULT_TEST_URL = 'https://www.gstatic.com/generate_204'
const TEST_URL = 'https://probe.example/generate_204'
const MAX_DELAY = 65535
const HOME = '/etc/mihomo'
const EPOCH = '1970-01-01T00:00:00Z'
const ZERO_TIME = '0001-01-01T00:00:00Z'
const MB = 1024 * 1024
const GB = 1024 * MB
const LEVELS = ['debug', 'info', 'warning', 'error', 'silent']

// --- Seeded random -----------------------------------------------------------

/** Small deterministic generator (mulberry32) with helpers. */
export function createRng(seed = 1) {
  let a = seed >>> 0
  const next = () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const int = (min, max) => min + Math.floor(next() * (max - min + 1))
  return {
    next,
    int,
    chance: (p) => next() < p,
    pick: (list) => list[Math.floor(next() * list.length)],
    range: (min, max) => min + next() * (max - min),
    /** Exponentially distributed value with the given mean. */
    exp: (mean) => -Math.log(1 - next()) * mean,
    weighted(list, weight) {
      let total = 0
      for (const x of list) total += weight(x)
      let r = next() * total
      for (const x of list) if ((r -= weight(x)) < 0) return x
      return list[list.length - 1]
    },
    uuid() {
      const h = Array.from({ length: 32 }, () => int(0, 15).toString(16))
      h[12] = '4'
      h[16] = '89ab'[int(0, 3)]
      const s = h.join('')
      return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`
    },
  }
}

function hashString(text) {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  return h >>> 0
}

// --- Static catalogue --------------------------------------------------------

/** 18 invented LAN devices. The API never reports names: use these as demo labels. */
export const DEVICES = [
  { ip: '192.168.1.10', name: 'Living room TV', weight: 8, likes: ['streaming'] },
  { ip: '192.168.1.11', name: 'Bedroom TV', weight: 4, likes: ['streaming'] },
  { ip: '192.168.1.20', name: 'Desktop PC', weight: 10, likes: ['dev', 'gaming', 'ai', 'web'] },
  { ip: '192.168.1.21', name: 'Work laptop', weight: 9, likes: ['dev', 'web', 'ai'] },
  { ip: '192.168.1.22', name: 'Family laptop', weight: 6, likes: ['web', 'social'] },
  { ip: '192.168.1.30', name: 'Phone A', weight: 7, likes: ['social', 'messenger', 'streaming'] },
  { ip: '192.168.1.31', name: 'Phone B', weight: 7, likes: ['social', 'messenger', 'web'] },
  { ip: '192.168.1.32', name: 'Kid phone', weight: 5, likes: ['streaming', 'gaming', 'social'] },
  { ip: '192.168.1.33', name: 'Old phone', weight: 1, likes: ['messenger'] },
  { ip: '192.168.1.40', name: 'Tablet', weight: 4, likes: ['streaming', 'web'] },
  { ip: '192.168.1.41', name: 'E-reader', weight: 1, likes: ['web'] },
  { ip: '192.168.1.50', name: 'Game console', weight: 4, likes: ['gaming'] },
  { ip: '192.168.1.60', name: 'NAS', weight: 5, likes: ['p2p', 'local', 'dev'] },
  { ip: '192.168.1.61', name: 'Media server', weight: 3, likes: ['p2p', 'streaming'] },
  { ip: '192.168.1.70', name: 'Smart speaker', weight: 2, likes: ['streaming', 'iot'] },
  { ip: '192.168.1.71', name: 'Robot vacuum', weight: 1, likes: ['iot'] },
  { ip: '192.168.1.72', name: 'Door camera', weight: 2, likes: ['iot'] },
  { ip: '192.168.1.80', name: 'Printer', weight: 1, likes: ['iot', 'local'] },
]

// [category, hosts, port, network, mean lifetime s, down bytes/s, up bytes/s]
const SITES = [
  ['streaming', ['cdn1.vidriver.example', 'cdn2.vidriver.example', 'edge.filmbox.example', 'live.sportcast.example'], 443, 'tcp', 90, 420_000, 5_000],
  ['streaming', ['audio.tunewave.example', 'covers.tunewave.example'], 443, 'tcp', 120, 32_000, 800],
  ['streaming', ['quic.vidriver.example'], 443, 'udp', 80, 380_000, 6_000],
  ['ai', ['api.thinkbot.example', 'chat.thinkbot.example', 'studio.pixelmind.example'], 443, 'tcp', 60, 5_000, 1_500],
  ['messenger', ['gw.chatpigeon.example', 'media.chatpigeon.example', 'push.quicknote.example'], 443, 'tcp', 400, 1_200, 700],
  ['messenger', ['call.chatpigeon.example'], 3478, 'udp', 160, 48_000, 45_000],
  ['social', ['feed.photoloop.example', 'img.photoloop.example', 'www.townsquare.example'], 443, 'tcp', 50, 40_000, 2_000],
  ['gaming', ['login.questhub.example', 'cdn.questhub.example'], 443, 'tcp', 80, 90_000, 1_000],
  ['gaming', ['eu1.arena.example', 'eu2.arena.example'], 27015, 'udp', 300, 14_000, 9_000],
  ['dev', ['git.codebarn.example', 'registry.packly.example', 'docs.packly.example'], 443, 'tcp', 45, 60_000, 6_000],
  ['dev', ['ssh.codebarn.example'], 22, 'tcp', 700, 900, 400],
  ['web', ['www.daily-herald.example', 'static.daily-herald.example', 'maps.wayfinder.example', 'shop.cartwheel.example', 'mail.postbox.example', 'www.openpedia.example'], 443, 'tcp', 35, 14_000, 1_200],
  ['web', ['captive.probe.example'], 80, 'tcp', 6, 300, 200],
  ['bank', ['online.firstbank.example', 'api.payline.example'], 443, 'tcp', 60, 3_000, 1_500],
  ['ads', ['track.adsprout.example', 'pixel.adsprout.example', 'metrics.clickmill.example'], 443, 'tcp', 2, 0, 0],
  ['iot', ['cloud.homegear.example', 'mqtt.homegear.example', 'firmware.homegear.example'], 8883, 'tcp', 900, 120, 160],
  ['local', ['nas.home.lan', 'printer.home.lan'], 445, 'tcp', 100, 160_000, 60_000],
  ['p2p', [''], 51413, 'tcp', 120, 30_000, 26_000],
  ['p2p', [''], 6881, 'udp', 60, 4_000, 5_000],
].flatMap(([cat, hosts, port, network, life, down, up]) =>
  hosts.map((host) => ({ cat, host, port, network, life, down, up })))

const CAT_WEIGHT = { streaming: 8, ai: 4, messenger: 6, social: 6, gaming: 4, dev: 5, web: 9, bank: 1, ads: 4, iot: 5, local: 2, p2p: 3 }

const COUNTRIES = {
  NL: ['🇳🇱', 'Amsterdam', 48], DE: ['🇩🇪', 'Frankfurt', 42], FR: ['🇫🇷', 'Paris', 55],
  FI: ['🇫🇮', 'Helsinki', 38], SE: ['🇸🇪', 'Stockholm', 44], GB: ['🇬🇧', 'London', 60],
  PL: ['🇵🇱', 'Warsaw', 40], ES: ['🇪🇸', 'Madrid', 72], CH: ['🇨🇭', 'Zürich', 52],
  US: ['🇺🇸', 'New York', 135], CA: ['🇨🇦', 'Toronto', 142], BR: ['🇧🇷', 'São Paulo', 230],
  JP: ['🇯🇵', 'Tokyo', 210], SG: ['🇸🇬', 'Singapore', 190], KR: ['🇰🇷', 'Seoul', 225],
  TR: ['🇹🇷', 'Istanbul', 66], KZ: ['🇰🇿', 'Almaty', 58], AU: ['🇦🇺', 'Sydney', 290],
}
const EUROPE = ['NL', 'DE', 'FR', 'FI', 'SE', 'GB', 'PL', 'ES', 'CH']
const AMERICA = ['US', 'CA', 'BR']
const ASIA = ['JP', 'SG', 'KR', 'KZ', 'TR']

const PROVIDER_DEFS = [
  { name: 'Aurora', count: 92, vehicle: 'HTTP', types: ['Vless', 'Vless', 'Hysteria2', 'Trojan'], countries: Object.keys(COUNTRIES), dead: 0.05, slow: 1, usedGB: [38, 214], totalGB: 500, days: 47 },
  { name: 'Nimbus', count: 78, vehicle: 'HTTP', types: ['Vmess', 'Shadowsocks', 'Tuic'], countries: Object.keys(COUNTRIES), dead: 0.09, slow: 1.35, usedGB: [22, 178], totalGB: 200, days: 5 },
  { name: 'Backup Lite', count: 52, vehicle: 'HTTP', types: ['Shadowsocks', 'Trojan'], countries: ['NL', 'DE', 'FI', 'US', 'SG'], dead: 0.45, slow: 1.8, usedGB: [5, 71], totalGB: 100, days: -3, failure: '403 Forbidden' },
  { name: 'Homelab', count: 28, vehicle: 'File', types: ['WireGuard', 'AnyTLS', 'Mieru'], countries: ['NL', 'FI', 'PL', 'KZ', 'JP'], dead: 0.03, slow: 0.9 },
]

// Three HTTP providers each sell a node with these exact names. Like the core, a
// group lists every copy, but looking one up by name finds the first.
const SHARED_NODES = [['🇩🇪 Germany 1', 'DE'], ['🇳🇱 Netherlands 1', 'NL'], ['🇺🇸 United States 1', 'US']]
const SHARED_FROM = 10

const STATIC_NODES = [
  { name: '🏢 Office gateway', type: 'WireGuard', country: 'DE', base: 35 },
  { name: '🧪 Test bench', type: 'Socks5', country: 'NL', base: 90, dead: true },
]

const byCountry = (...codes) => (n) => codes.includes(n.country)
const inProviders = (names, filter = () => true) => (n) => names.includes(n.provider) && filter(n)

// `proxies` are static members, `use` selects provider nodes.
const GROUP_DEFS = [
  { name: '🚀 Proxy', type: 'Selector', proxies: ['⚡ Auto', '🛟 Failover', '⚖️ Balance', '🇪🇺 Europe', '🌎 America', '🌏 Asia', '🏢 Office gateway', 'DIRECT'], use: inProviders(['Aurora', 'Nimbus', 'Backup Lite', 'Homelab']) },
  { name: '⚡ Auto', type: 'URLTest', use: inProviders(['Aurora', 'Nimbus']), testUrl: TEST_URL, icon: 'https://icons.example/auto.png' },
  { name: '🛟 Failover', type: 'Fallback', proxies: ['🧪 Test bench'], use: inProviders(['Backup Lite', 'Homelab'], byCountry('NL', 'FI', 'DE')), testUrl: TEST_URL },
  { name: '⚖️ Balance', type: 'LoadBalance', use: inProviders(['Aurora'], byCountry('NL', 'DE', 'FI')), testUrl: TEST_URL },
  { name: '🇪🇺 Europe', type: 'URLTest', use: inProviders(['Aurora', 'Nimbus', 'Homelab'], byCountry(...EUROPE)), testUrl: TEST_URL, icon: 'https://icons.example/europe.png' },
  { name: '🌎 America', type: 'URLTest', use: inProviders(['Aurora', 'Nimbus'], byCountry(...AMERICA)), testUrl: TEST_URL, expected: '200/204' },
  { name: '🌏 Asia', type: 'Selector', use: inProviders(['Aurora', 'Nimbus'], byCountry(...ASIA)) },
  { name: '🎬 Streaming', type: 'Selector', proxies: ['🇪🇺 Europe', '🌎 America', '🌏 Asia', '🚀 Proxy', 'DIRECT'], icon: 'https://icons.example/tv.png' },
  { name: '🤖 AI', type: 'Selector', proxies: ['🌎 America', '🇪🇺 Europe', '🚀 Proxy'], use: inProviders(['Aurora'], byCountry('US', 'CA')) },
  { name: '💬 Messengers', type: 'Fallback', proxies: ['🇪🇺 Europe', '⚡ Auto', '🚀 Proxy'], testUrl: TEST_URL },
  { name: '🎮 Gaming', type: 'Selector', proxies: ['DIRECT', '🇪🇺 Europe', '⚡ Auto'] },
  { name: '🧊 Reserve', type: 'URLTest', use: () => false, testUrl: TEST_URL, emptyFallback: 'REJECT' },
  { name: '🧰 Service checks', type: 'Selector', proxies: ['DIRECT', '🚀 Proxy'], hidden: true },
  { name: '🐟 Everything else', type: 'Selector', proxies: ['🚀 Proxy', 'DIRECT', '🧊 Reserve', 'REJECT'] },
]

const BUILTINS = { DIRECT: 'Direct', REJECT: 'Reject', 'REJECT-DROP': 'RejectDrop', COMPATIBLE: 'Compatible', PASS: 'Pass', 'PASS-RULE': 'PassRule' }

const RULE_PROVIDER_DEFS = [
  { name: 'ads', cats: ['ads'], count: 48210, behavior: 'Domain', format: 'MrsRule', target: 'REJECT' },
  { name: 'streaming', cats: ['streaming'], count: 1284, behavior: 'Domain', format: 'YamlRule', target: '🎬 Streaming' },
  { name: 'ai-services', cats: ['ai'], count: 96, behavior: 'Classical', format: 'YamlRule', target: '🤖 AI' },
  { name: 'messengers', cats: ['messenger'], count: 212, behavior: 'Classical', format: 'TextRule', target: '💬 Messengers' },
  { name: 'gaming', cats: ['gaming'], count: 640, behavior: 'Domain', format: 'YamlRule', target: '🎮 Gaming' },
  { name: 'developer-tools', cats: ['dev'], count: 388, behavior: 'Domain', format: 'TextRule', target: '🚀 Proxy' },
  { name: 'banking', cats: ['bank'], count: 731, behavior: 'Domain', format: 'YamlRule', target: 'DIRECT' },
  { name: 'broken-mirror', cats: [], count: 0, behavior: 'IPCIDR', format: 'MrsRule', target: '🚀 Proxy', failure: 'i/o timeout' },
  { name: 'office-networks', cats: [], count: 14, behavior: 'IPCIDR', format: 'TextRule', target: '🚀 Proxy', vehicle: 'File' },
  { name: 'home-devices', cats: ['iot'], count: 3, behavior: 'Classical', format: '', target: 'DIRECT', vehicle: 'Inline', payload: ['DOMAIN-SUFFIX,homegear.example', 'DOMAIN,time.example', 'DST-PORT,8883'] },
]

const WORDS_A = ['blue', 'silver', 'north', 'quiet', 'rapid', 'green', 'lucky', 'solar', 'amber', 'cedar', 'delta', 'ember', 'frost', 'grand', 'harbor', 'ivory', 'jade', 'kite', 'lunar', 'maple']
const WORDS_B = ['shop', 'press', 'cloud', 'labs', 'board', 'games', 'media', 'travel', 'school', 'health', 'radio', 'forum', 'photo', 'works', 'store', 'music', 'news', 'wiki', 'mail', 'maps']

const DNS_TYPES = { A: 1, NS: 2, CNAME: 5, SOA: 6, PTR: 12, MX: 15, TXT: 16, AAAA: 28, SRV: 33, NAPTR: 35, DS: 43, DNSKEY: 48, SVCB: 64, HTTPS: 65, ANY: 255, CAA: 257 }

function baseConfigs() {
  return {
    port: 0, 'socks-port': 0, 'redir-port': 7892, 'tproxy-port': 7893, 'mixed-port': 7890,
    tun: {
      enable: true, device: 'mihomo', stack: 'Mixed', 'dns-mode': '', 'dns-hijack': ['0.0.0.0:53'],
      'auto-route': true, 'auto-detect-interface': true, mtu: 1500, 'inet4-address': ['198.18.0.1/30'],
      'auto-redirect': true, 'strict-route': true, 'udp-timeout': 300, 'file-descriptor': 0,
    },
    'tuic-server': { enable: false, listen: '', certificate: '', 'private-key': '', 'ech-key': '', 'mux-option': { brutal: { enabled: false } } },
    'ss-config': '', 'vmess-config': '',
    authentication: ['guest'], 'skip-auth-prefixes': ['127.0.0.1/32', '192.168.1.0/24'],
    'lan-allowed-ips': ['0.0.0.0/0', '::/0'], 'lan-disallowed-ips': null,
    'allow-lan': true, 'bind-address': '*', 'inbound-tfo': false, 'inbound-mptcp': false,
    mode: 'rule', 'unified-delay': true, 'log-level': 'info', ipv6: false,
    'interface-name': '', 'routing-mark': 0,
    'geox-url': {
      'geo-ip': 'https://geo.example/geoip.dat', mmdb: 'https://geo.example/country.mmdb',
      asn: 'https://geo.example/asn.mmdb', 'geo-site': 'https://geo.example/geosite.dat',
    },
    'geo-auto-update': true, 'geo-update-interval': 24, 'geodata-mode': false,
    'geodata-loader': 'memconservative', 'geosite-matcher': 'succinct',
    'tcp-concurrent': true, 'find-process-mode': 'off', sniffing: true,
    'global-ua': 'mock-core/1.0', 'etag-support': true,
    'keep-alive-idle': 15, 'keep-alive-interval': 15, 'disable-keep-alive': false,
  }
}

// --- Helpers -----------------------------------------------------------------

const clone = (v) => JSON.parse(JSON.stringify(v))
const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)

export function ipInCidr(ip, cidr) {
  const [net, bits = '32'] = cidr.split('/')
  const toInt = (s) => {
    const p = s.split('.')
    return p.length === 4 ? p.reduce((n, x) => n * 256 + Number(x), 0) : NaN
  }
  const a = toInt(ip)
  const b = toInt(net)
  if (Number.isNaN(a) || Number.isNaN(b)) return false
  const size = 2 ** (32 - Number(bits))
  return Math.floor(a / size) === Math.floor(b / size)
}

const isPrivate = (ip) => ipInCidr(ip, '192.168.0.0/16') || ipInCidr(ip, '10.0.0.0/8') || ipInCidr(ip, '172.16.0.0/12')

/** Stable documentation-range address for a name. */
function docIp(name) {
  if (name.endsWith('.lan')) return '192.168.1.60'
  const h = hashString(name)
  const nets = ['192.0.2', '198.51.100', '203.0.113']
  return `${nets[h % 3]}.${(h >>> 8) % 253 + 1}`
}

/** null = accept all, undefined = invalid. */
function parseRanges(text) {
  if (!text || text === '*') return null
  const out = []
  for (const part of text.replaceAll(',', '/').split('/')) {
    if (!part) continue
    const m = /^(\d+)(?:-(\d+))?$/.exec(part)
    if (!m || Number(m[2] ?? m[1]) > 65535) return undefined
    out.push([Number(m[1]), Number(m[2] ?? m[1])])
  }
  return out
}

const inRanges = (ranges, n) => !ranges || ranges.length === 0 || ranges.some(([a, b]) => n >= a && n <= b)

function parseBoundedInt(text, max) {
  if (!/^[+-]?\d+$/.test(text ?? '')) return null
  const n = Number(text)
  return n > max || n < -max - 1 ? null : n
}

const ok = (json) => ({ status: 200, json })
const noContent = () => ({ status: 204 })
const fail = (status, message) => ({ status, json: { message } })
const badRequest = () => fail(400, 'Body invalid')
const notFound = () => fail(404, 'Resource not found')
const plain404 = () => ({ status: 404, raw: '404 page not found\n', contentType: 'text/plain; charset=utf-8' })
const notAllowed = () => ({ status: 405, raw: '', contentType: 'text/plain; charset=utf-8' })

function parseBody(body) {
  try {
    return { value: JSON.parse(body ?? '') }
  } catch {
    return { error: true }
  }
}

/** Reads only top-level `key: scalar` lines; enough to simulate a payload. */
function parseTopLevelYaml(text) {
  const out = {}
  const lines = text.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (/^ *\t/.test(line)) return { error: `yaml: line ${i + 1}: found character that cannot start any token` }
    if (!line.trim() || line.trim().startsWith('#') || /^[\s-]/.test(line)) continue
    const m = /^["']?([\w-]+)["']?:(?:\s+(.*))?$/.exec(line)
    if (!m) return { error: `yaml: line ${i + 1}: could not find expected ':'` }
    const raw = (m[2] ?? '').replace(/(^|\s+)#.*$/, '').trim()
    if (raw === '') continue
    out[m[1]] = raw === 'true' ? true : raw === 'false' ? false : /^\d+$/.test(raw) ? Number(raw) : raw.replace(/^(["'])(.*)\1$/, '$2')
  }
  return { value: out }
}

const PORT_KEYS = ['port', 'socks-port', 'redir-port', 'tproxy-port', 'mixed-port']
const LISTENER_KEYS = [...PORT_KEYS, 'allow-lan', 'bind-address', 'skip-auth-prefixes', 'lan-allowed-ips', 'lan-disallowed-ips']
/** Binding one of these fails, like a port already used on a router. */
const BUSY_PORTS = [53, 80, 9090]
const isPort = (v) => Number.isInteger(v)
const isBool = (v) => typeof v === 'boolean'
const isStr = (v) => typeof v === 'string'
const isCidrs = (v) => Array.isArray(v) && v.every((x) => isStr(x) && x.includes('/'))
// The core reads these in any letter case.
const ENUMS = ['mode', 'log-level', 'find-process-mode']
const PATCH_FIELDS = {
  ...Object.fromEntries(PORT_KEYS.map((k) => [k, isPort])),
  'ss-config': isStr, 'vmess-config': isStr,
  'allow-lan': isBool, 'bind-address': isStr,
  'skip-auth-prefixes': isCidrs, 'lan-allowed-ips': isCidrs, 'lan-disallowed-ips': isCidrs,
  mode: (v) => isStr(v) && ['rule', 'global', 'direct'].includes(v.toLowerCase()),
  'log-level': (v) => isStr(v) && LEVELS.includes(v.toLowerCase()),
  ipv6: isBool, sniffing: isBool, 'tcp-concurrent': isBool,
  'find-process-mode': (v) => isStr(v) && ['strict', 'always', 'off'].includes(v.toLowerCase()),
  'interface-name': isStr,
}
const TUN_READONLY = ['inet4-address', 'exclude-src-port', 'exclude-src-port-range', 'exclude-dst-port', 'exclude-dst-port-range', 'disable-icmp-forwarding']
const TUN_STACKS = { gvisor: 'gVisor', system: 'System', mixed: 'Mixed', mips: 'Mips' }

// --- Core --------------------------------------------------------------------

/**
 * @param {object} [options]
 * @param {number} [options.seed] Same seed and clock give the same data.
 * @param {number} [options.connections] Target number of open connections, 0 to 3000.
 * @param {() => number} [options.now] Clock in ms.
 * @param {number} [options.speed] Divides every simulated wait (delay tests, updates).
 * @param {number} [options.restartMs] How long a restart keeps the core offline.
 * @param {string} [options.version]
 */
export function createMockCore(options = {}) {
  const { seed = 20261216, now = Date.now, speed = 1, restartMs = 3000 } = options
  const clampTarget = (n) => Math.max(0, Math.min(3000, Math.floor(Number(n)) || 0))
  let targetConnections = clampTarget(options.connections ?? 80)
  let version = options.version ?? 'alpha-148bb6b'
  const rng = createRng(seed)
  const iso = (ms = now()) => new Date(ms).toISOString()
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms) / speed))

  /** @type {Record<string, Set<(event:any)=>void>>} */
  const listeners = { log: new Set(), tick: new Set(), restart: new Set() }
  const emit = (type, event) => listeners[type].forEach((fn) => fn(event))
  const log = (level, message) => {
    if (listeners.log.size) emit('log', { level, message, time: now() })
  }

  const fileConfigs = baseConfigs()
  let configs = clone(fileConfigs)
  let offlineUntil = 0
  let geoBusy = false
  let coreUpdated = false
  const storage = new Map()
  const dnsCache = new Map()
  const fakeIps = new Map()
  const isOffline = () => now() < offlineUntil

  // Nodes ---------------------------------------------------------------------

  const nodes = new Map()
  const providers = new Map()

  function makeNode(def) {
    const node = {
      name: def.name, type: def.type, id: rng.uuid(), provider: def.provider ?? '', country: def.country ?? '',
      base: def.base ?? 0, dead: Boolean(def.dead), flaky: def.flaky ?? 0, refuses: rng.chance(0.4),
      server: docIp(def.name), history: [], extra: new Map(), alive: true,
      udp: def.type !== 'Socks5' && def.type !== 'Http', xudp: def.type === 'Vless' || def.type === 'Vmess',
      tfo: rng.chance(0.1), dialer: def.dialer ?? '',
    }
    if (!nodes.has(node.name)) nodes.set(node.name, node)
    return node
  }

  for (const [name, type] of Object.entries(BUILTINS)) makeNode({ name, type, base: 14 })
  for (const def of STATIC_NODES) makeNode(def)

  function addProviderNode(provider, serial) {
    const { def } = provider
    const shared = def.vehicle === 'HTTP' ? SHARED_NODES[serial - SHARED_FROM] : undefined
    const country = shared?.[1] ?? def.countries[(serial * 7 + rng.int(0, 2)) % def.countries.length]
    const [flag, city, base] = COUNTRIES[country]
    if (!shared) provider.serial[country] = (provider.serial[country] ?? 0) + 1
    const node = makeNode({
      name: shared?.[0] ?? `${flag} ${city} ${String(provider.serial[country]).padStart(2, '0')} · ${def.name}`,
      type: rng.pick(def.types), provider: def.name, country,
      base: Math.round(base * def.slow * rng.range(0.85, 1.7)),
      dead: rng.chance(def.dead), flaky: rng.chance(0.12) ? rng.range(0.05, 0.3) : 0,
      dialer: def.name === 'Homelab' && serial === 3 ? '🏢 Office gateway' : '',
    })
    provider.nodes.push(node)
    return node
  }

  for (const def of PROVIDER_DEFS) {
    const provider = { def, nodes: [], serial: {}, updatedAt: now() - rng.int(1, 20) * 3600_000, info: undefined, extraNode: null }
    if (def.usedGB) {
      provider.info = {
        Upload: Math.round(def.usedGB[0] * GB + rng.int(0, 900) * MB),
        Download: Math.round(def.usedGB[1] * GB + rng.int(0, 900) * MB),
        Total: def.totalGB * GB,
        Expire: Math.floor(now() / 1000) + def.days * 86400,
      }
    }
    providers.set(def.name, provider)
    for (let i = 0; i < def.count; i++) addProviderNode(provider, i)
  }

  // Groups --------------------------------------------------------------------

  const groups = new Map()
  const addGroup = (def) => groups.set(def.name, {
    name: def.name, type: def.type, def, selected: '', auto: '', history: [], extra: new Map(), alive: true, members: null,
  })
  GROUP_DEFS.forEach(addGroup)
  addGroup({ name: 'GLOBAL', type: 'Selector', proxies: ['DIRECT', 'REJECT', ...STATIC_NODES.map((n) => n.name), ...GROUP_DEFS.map((g) => g.name)] })
  groups.get('GLOBAL').selected = '🚀 Proxy'

  /** Every node, including copies that share a name. */
  const allNodes = () => [...[...nodes.values()].filter((n) => !n.provider), ...[...providers.values()].flatMap((p) => p.nodes)]

  const membersOf = (group) => {
    if (!group.members) {
      const list = [...(group.def.proxies ?? [])]
      if (group.def.use) for (const p of providers.values()) for (const n of p.nodes) if (group.def.use(n)) list.push(n.name)
      group.members = list.length ? list : [group.def.emptyFallback ?? 'COMPATIBLE']
    }
    return group.members
  }
  const groupUrl = (group) => group.def.testUrl ?? DEFAULT_TEST_URL
  const lookup = (name) => groups.get(name) ?? nodes.get(name)
  const aliveFor = (name, url) => {
    const p = lookup(name)
    return p ? (p.extra.get(url)?.alive ?? p.alive) : false
  }
  const delayFor = (name, url) => {
    if (!aliveFor(name, url)) return MAX_DELAY
    const p = lookup(name)
    return (p.extra.get(url)?.history ?? p.history).at(-1)?.delay || MAX_DELAY
  }

  /** Current member of a group; `key` picks a stable load-balance member. */
  function currentOf(group, key = '') {
    const members = membersOf(group)
    const url = groupUrl(group)
    if (group.type === 'Selector') return members.includes(group.selected) ? group.selected : members[0]
    if (group.type === 'LoadBalance') {
      const alive = members.filter((m) => aliveFor(m, url))
      const pool = alive.length ? alive : members
      return pool[hashString(key) % pool.length]
    }
    if (group.selected && members.includes(group.selected) && aliveFor(group.selected, url)) return group.selected
    if (group.type === 'Fallback') {
      group.selected = ''
      return members.find((m) => aliveFor(m, url)) ?? members[0]
    }
    // Keep the current choice unless another node is clearly faster.
    let best = members[0]
    let bestDelay = delayFor(best, url)
    for (const m of members) {
      const d = delayFor(m, url)
      if (d < bestDelay) [best, bestDelay] = [m, d]
    }
    const keep = members.includes(group.auto) && aliveFor(group.auto, url) && delayFor(group.auto, url) <= bestDelay + 50
    if (!keep) group.auto = best
    return group.auto
  }

  /** Names from the final node to `name`. */
  function chainOf(name, key) {
    const chain = [name]
    let group = groups.get(name)
    while (group && chain.length < 12) {
      const next = currentOf(group, key)
      chain.unshift(next)
      group = groups.get(next)
    }
    return chain
  }

  // Health --------------------------------------------------------------------

  function record(target, url, delay, time = now()) {
    const entry = { time: iso(time), delay }
    target.history = [...target.history, entry].slice(-10)
    target.alive = delay > 0
    const past = target.extra.get(url)?.history ?? []
    target.extra.set(url, { alive: delay > 0, history: [...past, entry].slice(-10) })
  }

  /** Latency roll without waiting: 0 means failure. */
  function rollDelay(node) {
    if (['Reject', 'RejectDrop', 'Pass', 'PassRule'].includes(node.type) || node.dead || rng.chance(node.flaky)) return 0
    const spike = rng.chance(0.04) ? rng.range(2, 5) : 1
    return Math.max(1, Math.round(node.base * rng.range(0.88, 1.18) * spike))
  }

  /** @returns {Promise<{delay:number, timedOut:boolean}>} */
  async function testProxy(name, url, timeout, ranges, target = lookup(name)) {
    let host = ''
    try {
      host = new URL(url).hostname
    } catch { /* an unusable URL is a failed test */ }
    if (!host || host.endsWith('.invalid')) {
      record(target, url, 0)
      return { delay: 0, timedOut: false }
    }
    const leaf = groups.has(name) ? nodes.get(chainOf(name, url)[0]) : target
    const delay = rollDelay(leaf)
    const failsFast = delay === 0 && (leaf.refuses || !leaf.dead)
    const duration = delay || (failsFast ? rng.int(20, 180) : Infinity)
    if (duration > timeout) {
      await wait(timeout)
      record(target, url, 0)
      return { delay: 0, timedOut: true }
    }
    await wait(duration)
    record(target, url, inRanges(ranges, url.includes('204') ? 204 : 200) ? delay : 0)
    return { delay, timedOut: false }
  }

  function backgroundCheck(time = now()) {
    for (const node of allNodes()) if (!(node.name in BUILTINS)) record(node, TEST_URL, rollDelay(node), time)
  }

  function rotateHealth() {
    for (const p of providers.values()) {
      const node = rng.pick(p.nodes)
      if (rng.chance(0.3)) node.dead = !node.dead
    }
    backgroundCheck()
    log('debug', `Finish A Health Checking {${rng.uuid()}}`)
  }

  for (let i = 9; i >= 0; i--) backgroundCheck(now() - i * 300_000 - 20_000)
  {
    // One url-test group starts pinned.
    const europe = groups.get('🇪🇺 Europe')
    europe.selected = membersOf(europe).find((m) => aliveFor(m, TEST_URL)) ?? ''
  }

  // Rules ---------------------------------------------------------------------

  const freshExtra = () => ({ disabled: false, hitCount: 0, hitAt: EPOCH, missCount: 0, missAt: EPOCH })
  /** @type {{type:string,payload:string,proxy:string,size:number,test?:(m:any)=>boolean,extra:any}[]} */
  const rules = []
  const TESTS = {
    Domain: (p) => (m) => m.host === p,
    DomainSuffix: (p) => (m) => m.host === p || m.host.endsWith(`.${p}`),
    DomainKeyword: (p) => (m) => m.host.includes(p),
    IPCIDR: (p) => (m) => ipInCidr(m.ip, p),
    SrcIPCIDR: (p) => (m) => ipInCidr(m.src, p),
    Network: (p) => (m) => m.network === p,
    GeoIP: (p) => (m) => (p === 'private' ? isPrivate(m.ip) : m.geo === p),
    GeoSite: (p) => (m) => m.cat === p,
    RuleSet: (p) => {
      const cats = RULE_PROVIDER_DEFS.find((d) => d.name === p)?.cats ?? []
      return (m) => cats.includes(m.cat)
    },
    Match: () => () => true,
  }
  const addRule = (type, payload, proxy, opts = {}) => {
    rules.push({ type, payload, proxy, size: opts.size ?? -1, test: opts.test ?? TESTS[type]?.(payload), extra: freshExtra() })
  }
  addRule('GeoIP', 'private', 'DIRECT', { size: 18 })
  addRule('DomainSuffix', 'lan', 'DIRECT')
  addRule('SrcIPCIDR', '192.168.1.71/32', 'DIRECT')
  addRule('RuleSet', 'ads', 'REJECT')
  addRule('DomainKeyword', 'telemetry', 'REJECT')
  addRule('AND', '((Network,udp) && (DstPort,443))', 'REJECT', { test: (m) => m.network === 'udp' && m.port === 443 })
  addRule('Domain', 'captive.probe.example', '🧰 Service checks')
  for (const def of RULE_PROVIDER_DEFS.slice(1)) addRule('RuleSet', def.name, def.target)
  addRule('DomainSuffix', 'daily-herald.example', '🇪🇺 Europe')
  addRule('DomainSuffix', 'openpedia.example', 'DIRECT')
  addRule('GeoSite', 'social', '🚀 Proxy', { size: 812 })
  addRule('ProcessName', 'backup-agent', 'DIRECT')
  addRule('DSCP', '46', '🎮 Gaming', { test: (m) => m.dscp === 46 })
  addRule('IPASN', '64500', '🇪🇺 Europe')
  addRule('OR', '((DstPort,51413) || (DstPort,6881))', 'DIRECT', { test: (m) => m.port === 51413 || m.port === 6881 })
  {
    const targets = ['🚀 Proxy', '🚀 Proxy', '🇪🇺 Europe', '🌎 America', 'DIRECT', 'DIRECT', '🌏 Asia', 'REJECT', '🎬 Streaming']
    const types = ['DomainSuffix', 'DomainSuffix', 'DomainSuffix', 'DomainSuffix', 'Domain', 'DomainKeyword', 'IPCIDR']
    const used = new Set()
    while (rules.length < 597) {
      const type = rng.pick(types)
      const word = `${rng.pick(WORDS_A)}-${rng.pick(WORDS_B)}${rng.int(1, 9)}`
      const payload = type === 'IPCIDR' ? `10.${rng.int(1, 250)}.${rng.int(0, 250)}.0/24`
        : type === 'DomainKeyword' ? word
          : `${type === 'Domain' ? 'www.' : ''}${word}.example`
      if (used.has(type + payload)) continue
      used.add(type + payload)
      addRule(type, payload, rng.pick(targets))
    }
  }
  addRule('GeoIP', 'nl', '🇪🇺 Europe', { size: 6120 })
  addRule('Network', 'udp', '🐟 Everything else')
  addRule('Match', '', '🐟 Everything else')

  {
    // Counters as if the core had already handled 48,000 connections.
    let left = 48_000
    rules.forEach((rule, i) => {
      const isLast = i === rules.length - 1
      const active = rule.test && rule.payload !== 'broken-mirror' && rule.payload !== 'office-networks'
      const share = isLast ? 1 : !active ? 0 : i < 25 ? rng.range(0.005, 0.12) : rng.chance(0.55) ? rng.range(0, 0.0012) : 0
      const hits = Math.floor(left * share)
      left -= hits
      rule.extra.hitCount = hits
      if (hits) rule.extra.hitAt = iso(now() - rng.int(1, i < 25 ? 600 : 500_000) * 1000)
      rule.extra.missCount = left
      if (left) rule.extra.missAt = iso(now() - rng.int(1, 30) * 1000)
    })
  }

  /** Evaluates the list like the core does: counters move, disabled rules are skipped. */
  function matchRule(meta) {
    const at = iso()
    for (const { extra, test, ...rule } of rules) {
      if (extra.disabled) continue
      if (test?.(meta)) {
        extra.hitCount++
        extra.hitAt = at
        return rule
      }
      extra.missCount++
      extra.missAt = at
    }
    return null
  }

  const ruleProviders = new Map(RULE_PROVIDER_DEFS.map((def) => [def.name, {
    def, count: def.count, updatedAt: def.failure ? null : now() - rng.int(1, 60) * 3600_000,
  }]))

  // Connections ---------------------------------------------------------------

  const connections = new Map()
  let uploadTotal = 6 * GB + rng.int(0, 900) * MB
  let downloadTotal = 48 * GB + rng.int(0, 900) * MB
  let traffic = { up: 0, down: 0 }
  let memoryInuse = 0
  let ticks = 0

  function assignFakeIp(host) {
    if (fakeIps.has(host)) return
    const n = fakeIps.size + 4
    const ip = `198.18.${(n >> 8) & 255}.${n & 255}`
    fakeIps.set(host, ip)
    log('debug', `[DNS] ${host} --> ${ip}`)
  }

  function inboundOf(router) {
    if (router) return { type: 'Inner', name: '', ip: '', port: '' }
    if (configs.tun.enable) return { type: 'Tun', name: 'DEFAULT-TUN', ip: '198.18.0.1', port: '0' }
    if (configs['tproxy-port']) return { type: 'TProxy', name: 'DEFAULT-TPROXY', ip: '192.168.1.1', port: String(configs['tproxy-port']) }
    return { type: rng.chance(0.5) ? 'HTTPS' : 'Socks5', name: 'DEFAULT-MIXED', ip: '192.168.1.1', port: String(configs['mixed-port']) }
  }

  /** Dials one connection; logs and gives up if the chosen node is down. */
  function openConnection(maxAge = 0) {
    const router = rng.chance(0.03)
    const device = router ? { ip: '192.168.1.1', likes: ['dev', 'web'] } : rng.weighted(DEVICES, (d) => d.weight)
    const site = rng.weighted(SITES, (s) => CAT_WEIGHT[s.cat] * (device.likes.includes(s.cat) ? 9 : 0.5))
    const isLan = site.host.endsWith('.lan')
    const realIp = site.host ? docIp(site.host) : `203.0.113.${rng.int(1, 254)}`
    const sport = rng.int(32768, 60999)
    const dscp = site.cat === 'gaming' && site.network === 'udp' ? 46 : 0
    const geo = ['nl', 'de', 'us', 'jp'][hashString(site.host || realIp) % 4]

    const { mode } = configs
    const rule = mode === 'rule'
      ? matchRule({ host: site.host, ip: site.host && !isLan ? '' : realIp, src: device.ip, port: site.port, network: site.network, cat: site.cat, dscp, geo })
      : null
    const target = mode === 'global' ? 'GLOBAL' : (rule?.proxy ?? 'DIRECT')
    const chains = chainOf(target, site.host || realIp)
    const leaf = nodes.get(chains[0])
    const src = `${device.ip}:${sport}`
    const dst = `${site.host || realIp}:${site.port}`
    const net = site.network.toUpperCase()

    if (leaf.dead || rng.chance(0.004)) {
      const by = rule ? ` (match ${rule.type}/${rule.payload})` : ''
      log('warning', `[${net}] dial ${target}${by} ${src} --> ${dst} error: ${leaf.server}:443 ${leaf.refuses ? 'connect: connection refused' : 'i/o timeout'}`)
      return
    }
    const via = chains.length > 1 ? `${chains.at(-1)}[${chains[0]}]` : chains[0]
    const how = rule ? `match ${rule.type}${rule.payload ? `(${rule.payload})` : ''} using ${via}`
      : mode === 'rule' ? `doesn't match any rule using ${via}` : `using ${target}`
    log('info', `[${net}] ${src} --> ${dst} ${how}`)

    const rejected = leaf.type === 'Reject' || leaf.type === 'RejectDrop'
    const direct = leaf.type === 'Direct'
    const inbound = inboundOf(router)
    const age = Math.min(maxAge, maxAge && rng.exp(site.life))
    // Most connections idle, a few carry the traffic.
    const intensity = rejected ? 0 : rng.exp(1) * (rng.chance(0.5) ? 1 : 0.12)
    const conn = {
      closeAt: now() + (rejected ? 1 : 2 + rng.exp(site.life)) * 1000,
      rateDown: site.down * intensity,
      rateUp: site.up * intensity,
      burst: 1,
      data: {
        id: rng.uuid(),
        metadata: {
          network: site.network, type: inbound.type, sourceIP: device.ip,
          destinationIP: !site.host || isLan || direct ? realIp : '',
          sourceGeoIP: null, destinationGeoIP: site.host ? null : [geo],
          sourceIPASN: '', destinationIPASN: site.host ? '' : '64500 Example Transit',
          sourcePort: String(sport), destinationPort: String(site.port),
          inboundIP: inbound.ip, inboundPort: inbound.port, inboundName: inbound.name, inboundUser: '',
          rematchName: '', host: site.host, dnsMode: site.host && configs.tun.enable ? 'fake-ip' : 'normal',
          uid: 0, process: router ? 'mihomo' : '', processPath: router ? '/usr/bin/mihomo' : '',
          specialProxy: '', specialRules: '',
          remoteDestination: rejected ? '' : direct ? realIp : leaf.server,
          dscp, sniffHost: configs.sniffing && site.host && site.port === 443 ? site.host : '',
        },
        upload: rejected ? 0 : rng.int(400, 3000), download: 0, start: iso(now() - age * 1000),
        chains, providerChains: chains.map((c) => nodes.get(c)?.provider ?? ''),
        rule: rule?.type ?? '', rulePayload: rule?.payload ?? '',
      },
    }
    conn.data.download += Math.round(conn.rateDown * age * 0.6)
    conn.data.upload += Math.round(conn.rateUp * age * 0.6)
    if (site.host && configs.tun.enable) assignFakeIp(site.host)
    connections.set(conn.data.id, conn)
  }

  function fillConnections(target, attempts, maxAge) {
    for (let i = 0; i < attempts && connections.size < target; i++) openConnection(maxAge)
  }
  fillConnections(targetConnections, targetConnections * 3, 1800)

  const snapshot = () => ({
    downloadTotal, uploadTotal,
    connections: connections.size ? Array.from(connections.values(), (c) => c.data) : null,
    memory: memoryInuse,
  })

  function memory() {
    memoryInuse = Math.round(46 * MB + connections.size * 21_000 + (Math.sin(ticks / 17) + 1) * 3 * MB + rng.next() * MB)
    return { inuse: memoryInuse, oslimit: 0 }
  }

  /** Advance the simulation. Call once per second. */
  function tick(dt = 1) {
    if (isOffline()) return
    ticks++
    const time = now()
    let up = 0
    let down = 0
    for (const [id, c] of connections) {
      if (c.closeAt <= time) {
        connections.delete(id)
        continue
      }
      if (rng.chance(0.15)) c.burst = rng.chance(0.4) ? 0 : rng.range(0.3, 2.4)
      const d = Math.round(c.rateDown * c.burst * dt * rng.range(0.7, 1.3))
      const u = Math.round(c.rateUp * c.burst * dt * rng.range(0.7, 1.3))
      c.data.download += d
      c.data.upload += u
      down += d
      up += u
    }
    downloadTotal += down
    uploadTotal += up
    traffic = { up: Math.round(up / dt), down: Math.round(down / dt) }

    const wave = targetConnections * (1 + 0.1 * Math.sin(ticks / 23))
    fillConnections(Math.min(3000, Math.round(wave)), Math.ceil(targetConnections * 0.12 * dt) + 1, 0)

    if (ticks % 300 === 0) rotateHealth()
    if (rng.chance(0.25)) log('debug', `[DNS] resolve ${rng.pick(SITES).host || 'time.example'} A from https://192.0.2.53:443/dns-query`)
    if (rng.chance(0.02)) log('warning', '[DNS] resolve gone.invalid error: all DNS requests failed, first error: context deadline exceeded')
    if (rng.chance(0.012)) log('error', '[Provider] broken-mirror pull error: Get "https://mirror.invalid/list.mrs": i/o timeout')
    emit('tick', { time })
  }

  // Serialisation -------------------------------------------------------------

  function proxyJson(name, node = nodes.get(name)) {
    const group = groups.get(name)
    const p = group ?? node
    const base = {
      name, type: p.type, alive: p.alive, history: p.history, extra: Object.fromEntries(p.extra),
      udp: group ? true : p.udp, uot: false, xudp: Boolean(p.xudp), tfo: Boolean(p.tfo), mptcp: false, smux: false,
      interface: '', 'routing-mark': 0, 'provider-name': p.provider ?? '', 'dialer-proxy': p.dialer ?? '',
    }
    if (!group) return { ...base, id: p.id }
    const out = {
      ...base, all: membersOf(group), hidden: Boolean(group.def.hidden), icon: group.def.icon ?? '',
      testUrl: group.type === 'Selector' ? (group.def.testUrl ?? '') : groupUrl(group),
      emptyFallback: group.def.emptyFallback ?? 'COMPATIBLE',
    }
    if (group.type !== 'LoadBalance') out.now = currentOf(group)
    if (group.type !== 'Selector') out.expectedStatus = group.def.expected ?? '*'
    if (group.type === 'URLTest' || group.type === 'Fallback') out.fixed = group.selected
    return out
  }

  const providerNames = () => [...providers.keys(), ...GROUP_DEFS.filter((g) => g.proxies).map((g) => g.name), 'default']

  function providerJson(name) {
    const p = providers.get(name)
    if (p) {
      return {
        name, type: 'Proxy', vehicleType: p.def.vehicle, proxies: p.nodes.map((n) => proxyJson(n.name, n)),
        testUrl: TEST_URL, expectedStatus: '*', updatedAt: iso(p.updatedAt), ...(p.info ? { subscriptionInfo: p.info } : {}),
      }
    }
    // Synthetic providers: one per group with static members, plus "default".
    const group = name === 'default' ? groups.get('GLOBAL') : groups.get(name)
    if (!group?.def.proxies || name === 'GLOBAL') return null
    return {
      name, type: 'Proxy', vehicleType: 'Compatible', proxies: group.def.proxies.map((n) => proxyJson(n)),
      testUrl: name === 'default' ? '' : groupUrl(group), expectedStatus: '*', updatedAt: ZERO_TIME,
    }
  }

  function ruleProviderJson(name) {
    const { def, count, updatedAt } = ruleProviders.get(name)
    return {
      behavior: def.behavior, format: def.format, name, ruleCount: count, type: 'Rule', vehicleType: def.vehicle ?? 'HTTP',
      updatedAt: updatedAt === null ? ZERO_TIME : iso(updatedAt), ...(def.payload ? { payload: def.payload } : {}),
    }
  }

  // Mutations -----------------------------------------------------------------

  /** Binds ports like the core: a failure is only logged and leaves the port at 0. */
  function settlePorts() {
    const taken = new Set(BUSY_PORTS)
    for (const key of PORT_KEYS) {
      const port = configs[key]
      if (port === 0) continue
      if (port < 0 || port > 65535 || taken.has(port)) {
        log('error', `Start ${key} server error: listen tcp :${port}: bind: address already in use`)
        configs[key] = 0
      } else taken.add(port)
    }
  }

  function isValidSection(value, current) {
    if (!isObject(value)) return false
    if ('enable' in value && !isBool(value.enable)) return false
    if ('stack' in value && !TUN_STACKS[String(value.stack).toLowerCase()]) return false
    return Object.entries(value).every(([k, v]) =>
      v === null || current[k] == null || (typeof v === typeof current[k] && Array.isArray(v) === Array.isArray(current[k])))
  }

  function patchConfigs(patch) {
    if (!isObject(patch)) return badRequest()
    const entries = Object.entries(patch).filter(([, v]) => v !== null)
    const isSection = (key) => key === 'tun' || key === 'tuic-server'
    for (const [key, value] of entries) {
      if (PATCH_FIELDS[key] && !PATCH_FIELDS[key](value)) return badRequest()
      if (isSection(key) && !isValidSection(value, configs[key])) return badRequest()
    }
    for (const [key, value] of entries) {
      if (ENUMS.includes(key)) configs[key] = value.toLowerCase()
      else if (PATCH_FIELDS[key]) configs[key] = value
      else if (isSection(key)) {
        const writable = Object.entries(value).filter(([k, v]) => v !== null && !(key === 'tun' && TUN_READONLY.includes(k)))
        // Omitting `enable` turns it off: the real core does the same.
        configs[key] = { ...configs[key], ...Object.fromEntries(writable), enable: value.enable ?? false }
        if (key === 'tun') configs.tun.stack = TUN_STACKS[configs.tun.stack.toLowerCase()]
      }
    }
    settlePorts()
    return noContent()
  }

  function resetRuntime() {
    for (const p of [...allNodes(), ...groups.values()]) Object.assign(p, { history: [], extra: new Map(), alive: true })
    for (const r of rules) r.extra = freshExtra()
    setTimeout(() => backgroundCheck(), 2000 / speed)
  }

  function applyConfigs(next, force) {
    const kept = Object.fromEntries(LISTENER_KEYS.map((k) => [k, configs[k]]))
    configs = { ...clone(next), ...(force ? {} : kept) }
    settlePorts()
    resetRuntime()
    for (const [id, c] of connections) if (c.data.providerChains.some(Boolean)) connections.delete(id)
    log('info', `Initial configuration complete, total time: ${rng.int(80, 400)}ms`)
  }

  function configsFromPayload(text) {
    const yaml = parseTopLevelYaml(text)
    if (yaml.error) return { error: yaml.error }
    const next = { ...baseConfigs(), ...Object.fromEntries(PORT_KEYS.map((k) => [k, 0])) }
    next.tun.enable = /^tun:[ \t]*\n(?:[ ]+.*\n|\n)*?[ ]+enable:[ ]*true/m.test(text)
    for (const [k, v] of Object.entries(yaml.value)) {
      if (!Object.hasOwn(next, k) || isObject(next[k])) continue
      if (PATCH_FIELDS[k] && !PATCH_FIELDS[k](v)) return { error: `yaml: unmarshal errors:\n  invalid value for ${k}: ${v}` }
      next[k] = ENUMS.includes(k) ? v.toLowerCase() : v
    }
    return { next }
  }

  async function reloadConfigs(body, force) {
    const { value, error } = parseBody(body)
    if (error || !isObject(value) || !isStr(value.payload ?? '') || !isStr(value.path ?? '')) return badRequest()
    const { payload, path } = value
    let next = fileConfigs
    if (payload) {
      const parsed = configsFromPayload(payload)
      if (parsed.error) return fail(400, parsed.error)
      next = parsed.next
    } else if (path) {
      if (!path.startsWith('/')) return fail(400, 'path is not a absolute path')
      if (!path.startsWith(`${HOME}/`) || path.includes('..')) {
        return fail(400, `path is not subpath of home directory or SAFE_PATHS: ${path} \n allowed paths: [${HOME}]`)
      }
      if (path !== `${HOME}/config.yaml`) return fail(400, `open ${path}: no such file or directory`)
    }
    await wait(700)
    applyConfigs(next, force)
    return noContent()
  }

  function restart() {
    // The response leaves first, then the process goes away.
    setTimeout(() => {
      offlineUntil = now() + restartMs
      connections.clear()
      dnsCache.clear()
      fakeIps.clear()
      uploadTotal = downloadTotal = memoryInuse = ticks = 0
      traffic = { up: 0, down: 0 }
      configs = clone(fileConfigs)
      resetRuntime()
      emit('restart', { ms: restartMs })
    }, 50)
  }

  async function updateProvider(name) {
    const p = providers.get(name)
    if (!p) return noContent()
    await wait(rng.int(400, 1400))
    if (p.def.failure) {
      log('error', `[Provider] ${name} pull error: ${p.def.failure}`)
      return fail(503, p.def.failure)
    }
    p.updatedAt = now()
    // Alternate between gaining and losing one node so that the list really changes.
    if (p.extraNode) {
      const gone = p.extraNode
      p.nodes = p.nodes.filter((n) => n !== gone)
      if (nodes.get(gone.name) === gone) nodes.delete(gone.name)
      p.serial[gone.country]--
      p.extraNode = null
    } else p.extraNode = addProviderNode(p, p.nodes.length)
    if (p.info) p.info.Download += rng.int(20, 400) * MB
    groups.forEach((g) => { g.members = null })
    log('info', `[Provider] ${name}'s content update`)
    return noContent()
  }

  async function updateRuleProvider(name) {
    const p = ruleProviders.get(name)
    await wait(rng.int(300, 1000))
    if (p.def.failure) {
      log('error', `[Provider] ${name} pull error: ${p.def.failure}`)
      return fail(503, `Get "https://mirror.invalid/list.mrs": ${p.def.failure}`)
    }
    p.updatedAt = now()
    if (!p.def.vehicle) p.count += rng.int(1, 12)
    log('info', `[Provider] ${name}'s content update`)
    return noContent()
  }

  async function checkProvider(provider) {
    const own = providers.get(provider.name)?.nodes ?? provider.proxies.map((p) => nodes.get(p.name))
    await wait(Math.min(8000, provider.proxies.length * 35))
    for (const node of own) {
      if (node && !(node.name in BUILTINS)) record(node, provider.testUrl || TEST_URL, rollDelay(node))
    }
    return noContent()
  }

  async function groupDelay(name, query) {
    const group = groups.get(name)
    if (!group) return notFound()
    const timeout = parseBoundedInt(query.get('timeout'), 2147483647)
    const ranges = parseRanges(query.get('expected'))
    if (timeout === null || ranges === undefined) return badRequest()
    const pinnable = group.type === 'URLTest' || group.type === 'Fallback'
    if (pinnable && query.get('keep-fixed') !== 'true') group.selected = ''
    const url = group.type === 'URLTest' ? groupUrl(group) : (query.get('url') ?? '')
    const results = {}
    await Promise.all(membersOf(group).map(async (m) => {
      const { delay } = await testProxy(m, url, timeout, ranges)
      if (delay) results[m] = delay
    }))
    return Object.keys(results).length ? ok(results) : fail(504, 'get delay: all proxies timeout')
  }

  async function proxyDelay(name, query, node) {
    const timeout = parseBoundedInt(query.get('timeout'), 32767)
    const ranges = parseRanges(query.get('expected'))
    if (timeout === null || ranges === undefined) return badRequest()
    const { delay, timedOut } = await testProxy(name, query.get('url') ?? '', timeout, ranges, node)
    if (timedOut) return fail(504, 'Timeout')
    return delay ? ok({ delay }) : fail(503, 'An error occurred in the delay test')
  }

  async function selectProxy(name, body) {
    const { value, error } = parseBody(body)
    if (error || !isObject(value) || !isStr(value.name ?? '')) return badRequest()
    const group = groups.get(name)
    if (!group || group.type === 'LoadBalance') return fail(400, 'Must be a Selector')
    if (!membersOf(group).includes(value.name)) return fail(400, 'Selector update error: proxy not exist')
    group.selected = value.name
    if (group.type === 'Fallback' && !aliveFor(value.name, groupUrl(group))) await testProxy(value.name, groupUrl(group), 5000, null)
    return noContent()
  }

  function unfixProxy(name) {
    const group = groups.get(name)
    if (group?.type !== 'URLTest' && group?.type !== 'Fallback') return badRequest()
    group.selected = ''
    return noContent()
  }

  /** Invented records: *.invalid is NXDOMAIN, servfail.* and timeout.* fail. */
  async function queryDns(query) {
    const type = query.get('type') || 'A'
    if (!Object.hasOwn(DNS_TYPES, type)) return fail(400, 'invalid query type')
    const code = DNS_TYPES[type]
    const name = (query.get('name') ?? '').replace(/\.$/, '').toLowerCase()
    const fqdn = `${name}.`
    const reply = { Status: 0, Question: [{ Name: fqdn, Qtype: code, Qclass: 1 }], TC: false, RD: true, RA: true, AD: false, CD: false }
    if (name.startsWith('timeout.')) {
      await wait(5000)
      return fail(500, 'all DNS requests failed, first error: context deadline exceeded')
    }
    if (name.startsWith('servfail.')) {
      await wait(120)
      return fail(500, 'all DNS requests failed, first error: server failure: SERVFAIL')
    }
    const key = `${name}/${type}`
    let entry = dnsCache.get(key)
    if (!entry || now() - entry.time >= entry.ttl * 1000) {
      await wait(rng.int(15, 90))
      if (!name || name.endsWith('.invalid')) {
        return ok({ ...reply, Status: 3, Authority: [{ name: '.', type: 6, TTL: 900, data: 'ns.root.example. admin.root.example. 2026121600 1800 900 604800 86400' }] })
      }
      const h = hashString(name)
      const ttl = 60 + (h % 5) * 60
      const rr = (data, owner = fqdn, t = code) => ({ name: owner, type: t, TTL: ttl, data })
      const isAlias = name.startsWith('www.')
      const alias = `edge-${h % 9}.cdn.example.`
      const owner = isAlias ? alias : fqdn
      const cname = isAlias ? [rr(alias, fqdn, 5)] : []
      const records = {
        A: () => [...cname, rr(docIp(name), owner), rr(docIp(`${name}#2`), owner)],
        AAAA: () => [...cname, rr(`2001:db8::${(h % 65535).toString(16)}`, owner)],
        CNAME: () => cname,
        MX: () => [rr(`10 mail.${fqdn}`)],
        NS: () => [rr('ns1.dns.example.'), rr('ns2.dns.example.')],
        TXT: () => [rr('"v=spf1 -all"')],
        SOA: () => [rr(`ns1.dns.example. admin.${fqdn} 2026121600 7200 3600 1209600 300`)],
        HTTPS: () => [rr('1 . alpn="h3,h2"')],
        CAA: () => [rr('0 issue "ca.example"')],
      }
      entry = { time: now(), ttl, answers: records[type]?.() ?? [] }
      dnsCache.set(key, entry)
      log('debug', `[DNS] ${name} --> [${entry.answers.map((a) => a.data).join(', ')}] ${type} from https://192.0.2.53:443/dns-query`)
    }
    const age = Math.floor((now() - entry.time) / 1000)
    const answers = entry.answers.map((a) => ({ ...a, TTL: Math.max(1, a.TTL - age) }))
    return ok({ ...reply, ...(answers.length ? { Answer: answers } : {}) })
  }

  async function updateGeo() {
    if (geoBusy) return fail(500, 'GEO database is updating, skip')
    geoBusy = true
    log('info', '[GEO] Start updating GEO database')
    await wait(1500)
    geoBusy = false
    return noContent()
  }

  /** The first upgrade succeeds; later ones report that nothing is newer. */
  async function upgradeCore(query) {
    await wait(300)
    if (coreUpdated && query.get('force') !== 'true') return fail(500, `update error: already using latest version ${version}`)
    await wait(1800)
    coreUpdated = true
    version = query.get('channel') === 'release' ? 'v1.19.99' : 'alpha-0d0c0de'
    log('info', 'updater: finished')
    restart()
    return ok({ status: 'ok' })
  }

  async function upgradeUi() {
    await wait(900)
    log('warning', 'mock: a real core would now have replaced the dashboard files')
    return ok({ status: 'ok' })
  }

  function putStorage(key, body) {
    const text = body ?? ''
    const size = (s) => new TextEncoder().encode(s).length
    if (parseBody(text).error) return badRequest()
    if (size(text) > MB) return fail(413, 'payload exceeds 1MB limit')
    if (size(key) > 64) {
      log('warning', `[CacheFile] skip storage for key ${key}: key exceeds 64 bytes`)
      return noContent()
    }
    storage.delete(key)
    storage.set(key, text)
    let total = 0
    for (const v of storage.values()) total += size(v)
    for (const [k, v] of storage) {
      if (total <= MB) break
      storage.delete(k)
      total -= size(v)
    }
    return noContent()
  }

  function disableRules(body) {
    const { value, error } = parseBody(body)
    if (!error && value === null) return noContent()
    if (error || !isObject(value) || !Object.entries(value).every(([k, v]) => /^-?\d+$/.test(k) && isBool(v))) return badRequest()
    for (const [k, v] of Object.entries(value)) if (rules[Number(k)]) rules[Number(k)].extra.disabled = v
    return noContent()
  }

  // Router --------------------------------------------------------------------

  const decode = (part) => {
    try {
      return decodeURIComponent(part)
    } catch {
      return part
    }
  }
  const mapOf = (names, toJson) => Object.fromEntries(names.map((n) => [n, toJson(n)]))

  /** Finds the method table for a path, a finished response, or null for an unknown path. */
  function route(parts, query, body) {
    const [root, b, c, d, e] = parts
    const size = parts.length
    const path = parts.slice(0, 3).join('/')

    if (size === 1) {
      switch (root) {
        case '': return { GET: () => ok({ hello: 'mihomo' }) }
        case 'version': return { GET: () => ok({ meta: true, version }) }
        case 'connections': return { GET: () => ok(snapshot()), DELETE: () => (connections.clear(), noContent()) }
        case 'configs': return {
          GET: () => ok(configs),
          PATCH: () => patchConfigs(parseBody(body).value),
          PUT: () => reloadConfigs(body, query.get('force') === 'true'),
        }
        case 'proxies': {
          const names = [...Object.keys(BUILTINS), ...STATIC_NODES.map((n) => n.name), ...groups.keys()].sort()
          return { GET: () => ok({ proxies: mapOf(names, proxyJson) }) }
        }
        case 'group': return { GET: () => ok({ proxies: [...groups.keys()].sort().map((n) => proxyJson(n)) }) }
        case 'rules': return {
          GET: () => ok({ rules: rules.map(({ type, payload, proxy, size: n, extra }, index) => ({ index, type, payload, proxy, size: n, extra })) }),
        }
        case 'restart': return { POST: () => (restart(), ok({ status: 'ok' })) }
        case 'upgrade': return { POST: () => upgradeCore(query) }
      }
      return null
    }

    switch (path) {
      case 'configs/geo': case 'upgrade/geo': return { POST: updateGeo }
      case 'upgrade/ui': return { POST: upgradeUi }
      case 'rules/disable': return { PATCH: () => disableRules(body) }
      case 'dns/query': return { GET: () => queryDns(query) }
      case 'cache/fakeip/flush': return { POST: () => (fakeIps.clear(), noContent()) }
      case 'cache/dns/flush': return { POST: () => (dnsCache.clear(), noContent()) }
      case 'providers/proxies': return { GET: () => ok({ providers: mapOf(providerNames(), providerJson) }) }
      case 'providers/rules': return { GET: () => ok({ providers: mapOf([...ruleProviders.keys()], ruleProviderJson) }) }
    }

    if (root === 'connections' && size === 2) return { DELETE: () => (connections.delete(b), noContent()) }
    if (root === 'storage' && size === 2) {
      return {
        GET: () => ({ status: 200, raw: storage.get(b) ?? 'null', contentType: 'application/json' }),
        PUT: () => putStorage(b, body),
        DELETE: () => (storage.delete(b), noContent()),
      }
    }
    if (root === 'proxies') {
      // Provider nodes are only reachable under /providers/proxies.
      if (!groups.has(b) && (!nodes.has(b) || nodes.get(b).provider)) return notFound()
      if (size === 2) return { GET: () => ok(proxyJson(b)), PUT: () => selectProxy(b, body), DELETE: () => unfixProxy(b) }
      if (size === 3 && c === 'delay') return { GET: () => proxyDelay(b, query) }
    }
    if (root === 'group') {
      if (!groups.has(b)) return notFound()
      if (size === 2) return { GET: () => ok(proxyJson(b)) }
      if (size === 3 && c === 'delay') return { GET: () => groupDelay(b, query) }
    }
    if (root === 'providers' && b === 'proxies') {
      const provider = providerJson(c)
      if (!provider) return notFound()
      if (size === 3) return { GET: () => ok(provider), PUT: () => updateProvider(c) }
      if (size === 4 && d === 'healthcheck') return { GET: () => checkProvider(provider) }
      if (!provider.proxies.some((p) => p.name === d)) return notFound()
      const node = providers.get(c)?.nodes.find((n) => n.name === d)
      if (size === 4) return { GET: () => ok(proxyJson(d, node)) }
      if (size === 5 && e === 'healthcheck') return { GET: () => proxyDelay(d, query, node) }
    }
    if (root === 'providers' && b === 'rules' && size === 3) {
      return ruleProviders.has(c) ? { PUT: () => updateRuleProvider(c) } : notFound()
    }
    return null
  }

  /**
   * One API request. Streams are not handled here: use traffic(), memory(),
   * snapshot() and on('log').
   * @param {MockRequest} req `path` is the encoded URL path.
   * @returns {Promise<MockResponse>}
   */
  async function handle(req) {
    if (isOffline()) return { status: 0, networkError: true }
    const method = (req.method ?? 'GET').toUpperCase()
    const parts = req.path.replace(/^\/+|\/$/g, '').split('/').map(decode)
    const found = route(parts, new URLSearchParams(req.query ?? {}), req.body)
    if (!found) return plain404()
    if ('status' in found) return found
    return Object.hasOwn(found, method) ? found[method]() : notAllowed()
  }

  return {
    handle,
    tick,
    snapshot,
    memory,
    traffic: () => ({ ...traffic, upTotal: uploadTotal, downTotal: downloadTotal }),
    isOffline,
    setConnectionTarget: (n) => { targetConnections = clampTarget(n) },
    /**
     * Subscribe to 'log', 'tick' or 'restart'. Returns the unsubscribe function.
     * @param {'log'|'tick'|'restart'} type
     * @param {(event:any)=>void} fn
     * @returns {() => void}
     */
    on(type, fn) {
      listeners[type].add(fn)
      return () => { listeners[type].delete(fn) }
    },
  }
}

/** True when a line of `level` passes the minimum level `min`. */
export function logPasses(level, min) {
  return min !== 'silent' && LEVELS.indexOf(level) >= LEVELS.indexOf(min)
}

export const isLogLevel = (level) => LEVELS.includes(level)

/** Formats a core 'log' event as a /logs message. */
export function formatLog({ level, message, time }, structured) {
  if (!structured) return { type: level, payload: message }
  const d = new Date(time)
  const clock = [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, '0')).join(':')
  return { time: clock, level: level === 'warning' ? 'warn' : level, message, fields: [] }
}
