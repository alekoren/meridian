/**
 * Self-test of the mock core: node mock/selftest.mjs
 *
 * Starts a server on a free port, exercises every endpoint, mutation, stream and
 * failure mode, then type-checks the captured responses against src/api/types.ts.
 * Exits with 1 if anything fails, or if TypeScript is missing.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { WebSocket } from 'ws'
import { createMockCore } from './data.mjs'
import { startServer } from './server.mjs'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const SPEED = 50
const RESTART_MS = 700
const AUTO = '⚡ Auto'
const PROXY = '🚀 Proxy'
const enc = encodeURIComponent
const TEST_QUERY = `url=${enc('https://probe.example/generate_204')}&timeout=5000`

let server = await startServer({ port: 0, speed: SPEED, restartMs: RESTART_MS })
const samples = []
let passed = 0
const failures = []

/** Raw request without connection reuse, so that dropped sockets cannot leak into the next call. */
function raw(method, path, { body, headers = {}, auth = true } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(server.url + path, {
      method, agent: false, headers: { ...(auth ? { authorization: 'Bearer demo' } : {}), ...headers },
    }, (res) => {
      let text = ''
      res.setEncoding('utf8')
      res.on('data', (c) => { text += c })
      res.on('end', () => {
        let json
        try { json = JSON.parse(text) } catch { /* not JSON */ }
        resolve({ status: res.statusCode, text, json, headers: res.headers })
      })
      res.on('error', reject)
    })
    req.on('error', reject)
    req.end(body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body))
  })
}

/** Request with an expected status. `type` also records the response for the type check. */
async function call(method, path, status, { type, message, ...options } = {}) {
  const res = await raw(method, path, options)
  assert.equal(res.status, status, `${method} ${path}: ${res.status} ${res.text.slice(0, 200)}`)
  if (status === 204) assert.equal(res.text, '')
  if (message) assert.match(res.json.message, message)
  if (message) samples.push(['ApiErrorBody', res.json])
  if (type) samples.push([type, res.json])
  return res.json
}
const get = (path, type) => call('GET', path, 200, { type })

/** Opens a socket and resolves with its first `count` messages. */
function listen(path, count, token = 'demo') {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${server.url.replace('http', 'ws')}${path}${path.includes('?') ? '&' : '?'}token=${token}`)
    const out = []
    const timer = setTimeout(() => { ws.terminate(); reject(new Error(`${path}: only ${out.length} messages`)) }, 10_000)
    const done = () => { clearTimeout(timer); ws.terminate() }
    ws.on('message', (m) => {
      out.push(JSON.parse(String(m)))
      if (out.length === count) { done(); resolve(out) }
    })
    ws.on('unexpected-response', (_, res) => { done(); reject(new Error(`status ${res.statusCode}`)) })
    ws.on('error', (e) => { done(); reject(e) })
  })
}

async function until(check, what, ms = 6000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await check().catch(() => false)) return
    await new Promise((r) => setTimeout(r, 50))
  }
  assert.fail(`timed out: ${what}`)
}

async function test(name, fn) {
  try {
    await fn()
    passed++
    console.log(`ok    ${name}`)
  } catch (error) {
    failures.push(name)
    console.log(`FAIL  ${name}\n      ${error.message}`)
  }
}

const config = () => get('/configs')
const proxy = (name) => get(`/proxies/${enc(name)}`)

// --- Basics ------------------------------------------------------------------

await test('hello, version, unknown routes and methods', async () => {
  await get('/', 'HelloResponse')
  assert.equal((await get('/version', 'VersionResponse')).version, 'alpha-148bb6b')
  assert.equal((await raw('GET', '/nope')).text, '404 page not found\n')
  await call('DELETE', '/configs', 405)
})

await test('authentication', async () => {
  await call('GET', '/version', 401, { auth: false, message: /Unauthorized/ })
  await call('GET', '/version', 401, { auth: false, headers: { authorization: 'Bearer wrong' } })
  await call('GET', '/version?token=demo', 401, { auth: false })
  await assert.rejects(listen('/traffic', 1, 'wrong'), /status 401/)
})

await test('CORS and private network preflight', async () => {
  const origin = 'http://dash.example'
  assert.equal((await raw('GET', '/version', { headers: { origin } })).headers['access-control-allow-origin'], '*')
  const res = await raw('OPTIONS', '/configs', {
    auth: false,
    headers: {
      origin, 'access-control-request-method': 'PATCH', 'access-control-request-headers': 'authorization,content-type',
      'access-control-request-private-network': 'true',
    },
  })
  assert.equal(res.status, 200)
  assert.equal(res.headers['access-control-allow-methods'], 'PATCH')
  assert.equal(res.headers['access-control-allow-private-network'], 'true')
})

// --- Streams -----------------------------------------------------------------

await test('/traffic and /memory', async () => {
  const [traffic, memory] = await Promise.all([listen('/traffic', 2), listen('/memory', 2)])
  assert.ok(traffic[1].downTotal >= traffic[0].downTotal)
  assert.equal(memory[0].inuse, 0)
  assert.ok(memory[1].inuse > 1e7)
  samples.push(['TrafficMessage', traffic[1]], ['MemoryMessage', memory[1]])
})

await test('/logs plain, structured, bad level', async () => {
  const [plain, structured] = await Promise.all([listen('/logs?level=debug', 3), listen('/logs?format=structured', 2)])
  plain.forEach((m) => samples.push(['PlainLogMessage', m]))
  structured.forEach((m) => samples.push(['StructuredLogMessage', m]))
  await assert.rejects(listen('/logs?level=loud', 1), /status 400/)
  await call('GET', '/logs?level=loud', 400)
})

await test('plain HTTP streaming', () => new Promise((resolve, reject) => {
  const req = http.get(`${server.url}/traffic`, { agent: false, headers: { authorization: 'Bearer demo' } }, (res) => {
    res.once('data', (chunk) => {
      req.destroy()
      try {
        assert.ok('up' in JSON.parse(String(chunk)))
        resolve()
      } catch (error) { reject(error) }
    })
  })
  req.on('error', reject)
}))

await test('/connections live, close one, close all', async () => {
  const frames = await listen('/connections?interval=500', 5)
  const last = new Map(frames.at(-1).connections.map((c) => [c.id, c]))
  const first = frames[0].connections
  assert.ok(first.length > 40)
  assert.ok(first.some((c) => last.get(c.id)?.download > c.download), 'some grow')
  assert.ok(first.some((c) => !last.has(c.id)), 'some close')
  assert.ok(last.size > first.filter((c) => last.has(c.id)).length, 'some open')
  const { connections } = await get('/connections', 'ConnectionsSnapshot')
  for (const c of connections) assert.equal(c.chains.length, c.providerChains.length)
  const { id } = connections[0]
  await call('DELETE', `/connections/${id}`, 204)
  await call('DELETE', '/connections/unknown', 204)
  assert.ok(!((await get('/connections')).connections ?? []).some((c) => c.id === id))
  await call('DELETE', '/connections', 204)
  assert.ok(((await get('/connections', 'ConnectionsSnapshot')).connections ?? []).length < 30)
})

// --- Proxies -----------------------------------------------------------------

await test('proxies, groups and providers read', async () => {
  const { proxies } = await get('/proxies', 'ProxiesResponse')
  const groups = (await get('/group', 'GroupsResponse')).proxies
  assert.equal(groups.length, 15)
  for (const type of ['Selector', 'URLTest', 'Fallback', 'LoadBalance']) assert.ok(groups.some((g) => g.type === type), type)
  assert.deepEqual(proxies['🧊 Reserve'].all, ['REJECT'])
  const { providers } = await get('/providers/proxies', 'ProxyProvidersResponse')
  const real = Object.values(providers).filter((p) => p.vehicleType !== 'Compatible')
  assert.deepEqual(real.map((p) => p.proxies.length), [92, 78, 52, 28])
  const now = Date.now() / 1000
  const { Aurora, Nimbus, 'Backup Lite': backup, Homelab } = providers
  const used = (p) => (p.subscriptionInfo.Upload + p.subscriptionInfo.Download) / p.subscriptionInfo.Total
  assert.ok(used(Aurora) < 1 && Aurora.subscriptionInfo.Expire > now)
  assert.ok(used(Nimbus) >= 1 && Nimbus.subscriptionInfo.Expire > now, 'Nimbus is out of quota')
  assert.ok(used(backup) < 1 && backup.subscriptionInfo.Expire < now, 'Backup Lite is expired')
  assert.equal(Homelab.subscriptionInfo, undefined)
  assert.ok(real.slice(0, 3).every((p) => p.proxies.some((n) => n.name === '🇩🇪 Germany 1')), 'same-named nodes')
  await get('/providers/proxies/Aurora', 'ProxyProvider')
  const node = Aurora.proxies[0].name
  await get(`/providers/proxies/Aurora/${enc(node)}`, 'ProxyNode')
  await call('GET', `/proxies/${enc(node)}`, 404, { message: /not found/ })
  await call('GET', '/providers/proxies/Nope', 404)
  await call('GET', '/providers/proxies/Aurora/Nope', 404)
})

await test('select a node; new connections follow it', async () => {
  const match = '🐟 Everything else'
  for (const name of ['🎬 Streaming', match]) await call('PUT', `/proxies/${enc(name)}`, 204, { body: { name: 'DIRECT' } })
  assert.equal((await proxy('🎬 Streaming')).now, 'DIRECT')
  await call('DELETE', '/connections', 204)
  await until(async () => {
    const list = (await get('/connections')).connections.filter((c) => c.chains.at(-1) === '🎬 Streaming')
    assert.ok(list.every((c) => c.chains[0] === 'DIRECT'))
    return list.length > 0
  }, 'a streaming connection through DIRECT')
  await call('PUT', `/proxies/${enc(match)}`, 400, { body: { name: 'Nope' }, message: /proxy not exist/ })
  await call('PUT', `/proxies/${enc('⚖️ Balance')}`, 400, { body: { name: 'DIRECT' }, message: /Must be a Selector/ })
  await call('PUT', `/proxies/${enc(match)}`, 400, { body: '{', message: /Body invalid/ })
  await call('PUT', '/proxies/Nope', 404, { body: { name: 'DIRECT' } })
})

await test('pin and unpin a url-test and a fallback', async () => {
  for (const name of [AUTO, '💬 Messengers']) {
    const pin = (await proxy(name)).all.at(-1)
    await call('PUT', `/proxies/${enc(name)}`, 204, { body: { name: pin } })
    assert.equal((await proxy(name)).fixed, pin)
    await call('DELETE', `/proxies/${enc(name)}`, 204)
    assert.equal((await proxy(name)).fixed, '')
  }
  await call('DELETE', `/proxies/${enc(PROXY)}`, 400)
})

await test('delay of one proxy: success, timeout, failure, bad input', async () => {
  await get(`/proxies/${enc('🏢 Office gateway')}/delay?${TEST_QUERY}`, 'DelayResponse')
  const before = (await proxy('🏢 Office gateway')).history.at(-1)
  assert.ok(before.delay > 0)
  await call('GET', `/proxies/${enc('🏢 Office gateway')}/delay?${TEST_QUERY.replace('5000', '1')}`, 504, { message: /Timeout/ })
  await call('GET', `/proxies/DIRECT/delay?url=${enc('https://gone.invalid/')}&timeout=500`, 503, { message: /delay test/ })
  for (const q of ['', 'timeout=x', 'timeout=40000', 'timeout=100&expected=abc']) await call('GET', `/proxies/DIRECT/delay?${q}`, 400)
  await call('GET', `/proxies/Nope/delay?${TEST_QUERY}`, 404)
})

await test('group delay: partial results, keep-fixed, all failed', async () => {
  const pin = (await proxy(AUTO)).all[1]
  await call('PUT', `/proxies/${enc(AUTO)}`, 204, { body: { name: pin } })
  await get(`/group/${enc(AUTO)}/delay?${TEST_QUERY}&keep-fixed=true`, 'GroupDelayResponse')
  assert.equal((await proxy(AUTO)).fixed, pin)
  const results = await get(`/group/${enc(AUTO)}/delay?${TEST_QUERY}`)
  const { all, fixed } = await proxy(AUTO)
  assert.equal(fixed, '')
  assert.ok(Object.keys(results).length > 50 && Object.keys(results).length < all.length)
  await call('GET', `/group/${enc('🧊 Reserve')}/delay?${TEST_QUERY}`, 504, { message: /all proxies timeout/ })
  await get(`/group/${enc(AUTO)}`, 'UrlTestGroup')
  await call('GET', '/group/DIRECT', 404)
})

await test('provider update, failure and health checks', async () => {
  const before = await get('/providers/proxies/Aurora')
  await call('PUT', '/providers/proxies/Aurora', 204)
  const after = await get('/providers/proxies/Aurora')
  assert.equal(after.proxies.length, before.proxies.length + 1)
  assert.notEqual(after.updatedAt, before.updatedAt)
  await call('PUT', '/providers/proxies/Aurora', 204)
  assert.equal((await get('/providers/proxies/Aurora')).proxies.length, before.proxies.length)
  await call('PUT', `/providers/proxies/${enc('Backup Lite')}`, 503, { message: /403 Forbidden/ })
  await call('GET', '/providers/proxies/Homelab/healthcheck', 204)
  const node = (await get('/providers/proxies/Homelab')).proxies.find((p) => p.alive)
  // A live node may fail a single roll by design.
  await until(async () => (await raw('GET', `/providers/proxies/Homelab/${enc(node.name)}/healthcheck?${TEST_QUERY}`)).status === 200, 'node health check')
})

// --- Rules -------------------------------------------------------------------

await test('rules: counters move, disabling diverts traffic', async () => {
  const { rules } = await get('/rules', 'RulesResponse')
  assert.equal(rules.length, 600)
  const sum = (list) => list.reduce((n, r) => n + r.extra.hitCount, 0)
  await until(async () => sum((await get('/rules')).rules) > sum(rules), 'hit counters')
  const target = rules.find((r) => r.type === 'RuleSet' && r.payload === 'streaming')
  await call('PATCH', '/rules/disable', 204, { body: { [target.index]: true, 99999: true } })
  const off = (await get('/rules')).rules[target.index].extra
  assert.equal(off.disabled, true)
  await call('DELETE', '/connections', 204)
  await until(async () => (await get('/connections')).connections.length > 40, 'refill')
  assert.ok(!(await get('/connections')).connections.some((c) => c.rulePayload === 'streaming'))
  assert.equal((await get('/rules')).rules[target.index].extra.hitCount, off.hitCount)
  await call('PATCH', '/rules/disable', 204, { body: { [target.index]: false } })
  await call('PATCH', '/rules/disable', 204, { body: 'null' })
  await call('PATCH', '/rules/disable', 400, { body: { a: true } })
  await call('PATCH', '/rules/disable', 400, { body: { 1: 'yes' } })
})

await test('rule providers', async () => {
  const { providers } = await get('/providers/rules', 'RuleProvidersResponse')
  assert.equal(Object.keys(providers).length, 10)
  await call('PUT', '/providers/rules/ads', 204)
  assert.ok((await get('/providers/rules')).providers.ads.ruleCount > providers.ads.ruleCount)
  await call('PUT', '/providers/rules/broken-mirror', 503, { message: /timeout/ })
  await call('PUT', '/providers/rules/nope', 404)
})

// --- Configs -----------------------------------------------------------------

await test('PATCH /configs', async () => {
  await get('/configs', 'Configs')
  await call('PATCH', '/configs', 204, { body: { mode: 'Global', 'log-level': 'DEBUG', 'find-process-mode': 'Off', 'allow-lan': false, unknown: 1 } })
  let c = await config()
  assert.deepEqual([c.mode, c['log-level'], c['allow-lan'], c.unknown], ['global', 'debug', false, undefined])
  await call('DELETE', '/connections', 204)
  await until(async () => (await get('/connections')).connections.length > 5, 'refill')
  assert.ok((await get('/connections')).connections.every((x) => x.chains.at(-1) === 'GLOBAL'))
  for (const body of [{ mode: 'fast', ipv6: true }, { 'mixed-port': '7890' }, { tun: { enable: true, stack: 'x' } }, '[]', '']) {
    await call('PATCH', '/configs', 400, { body })
  }
  assert.equal((await config()).ipv6, false, 'a rejected patch changes nothing')
  await call('PATCH', '/configs', 204, { body: { tun: { mtu: 9000 } } })
  c = await config()
  assert.deepEqual([c.tun.enable, c.tun.mtu], [false, 9000], 'omitting enable turns tun off')
  await call('PATCH', '/configs', 204, { body: { 'socks-port': 53 } })
  assert.equal((await config())['socks-port'], 0, 'a busy port reads back as 0')
})

await test('PUT /configs: errors, payload, reload', async () => {
  await call('PUT', '/configs', 400)
  await call('PUT', '/configs', 400, { body: { path: 'config.yaml' }, message: /absolute/ })
  await call('PUT', '/configs', 400, { body: { path: '/tmp/x.yaml' }, message: /SAFE_PATHS/ })
  await call('PUT', '/configs', 400, { body: { payload: 'mode: rule\n\tx: 1' }, message: /yaml/ })
  await call('PUT', '/configs?force=true', 204, { body: { payload: 'mode: direct\nmixed-port: 7999\nipv6: true\n' } })
  let c = await config()
  assert.deepEqual([c.mode, c['mixed-port'], c.ipv6], ['direct', 7999, true])
  await call('PUT', '/configs', 204, { body: {} })
  c = await config()
  assert.deepEqual([c.mode, c['mixed-port'], c.ipv6], ['rule', 7999, false], 'ports stay without force')
  await call('PUT', '/configs?force=true', 204, { body: { path: '/etc/mihomo/config.yaml' } })
  assert.equal((await config())['mixed-port'], 7890)
})

await test('geo update, also in parallel', async () => {
  const both = await Promise.all([raw('POST', '/configs/geo'), raw('POST', '/upgrade/geo')])
  assert.deepEqual(both.map((r) => r.status).sort(), [204, 500])
  await call('POST', '/upgrade/geo', 204)
})

// --- DNS, caches, storage ----------------------------------------------------

await test('DNS queries and cache flush', async () => {
  const a = await get('/dns/query?name=www.daily-herald.example', 'DnsQueryResponse')
  assert.ok(a.Answer.length > 1)
  assert.equal((await get('/dns/query?name=gone.invalid&type=AAAA', 'DnsQueryResponse')).Status, 3)
  for (const t of ['MX', 'TXT', 'NS', 'HTTPS', 'PTR']) await get(`/dns/query?name=openpedia.example&type=${t}`, 'DnsQueryResponse')
  await call('GET', '/dns/query?name=servfail.example', 500, { message: /SERVFAIL/ })
  await call('GET', '/dns/query?name=timeout.example', 500, { message: /deadline/ })
  await call('GET', '/dns/query?name=a.example&type=ZZ', 400, { message: /invalid query type/ })
  await call('POST', '/cache/dns/flush', 204)
  await call('POST', '/cache/fakeip/flush', 204)
})

await test('storage', async () => {
  assert.equal(await get('/storage/meridian'), null)
  await call('PUT', '/storage/meridian', 204, { body: { theme: 'dark', n: [1, 2] } })
  assert.deepEqual(await get('/storage/meridian', 'StorageResponse'), { theme: 'dark', n: [1, 2] })
  await call('PUT', '/storage/meridian', 400, { body: 'nope' })
  await call('PUT', '/storage/meridian', 413, { body: JSON.stringify('x'.repeat(1024 * 1024)) })
  await call('PUT', `/storage/${'k'.repeat(65)}`, 204, { body: '1' })
  assert.equal(await get(`/storage/${'k'.repeat(65)}`), null)
  await call('DELETE', '/storage/meridian', 204)
  assert.equal(await get('/storage/meridian'), null)
})

// --- Restart and upgrades ----------------------------------------------------

await test('restart drops sockets, resets configs, keeps selections and storage', async () => {
  await call('PATCH', '/configs', 204, { body: { mode: 'direct' } })
  await call('PUT', '/storage/keep', 204, { body: '1' })
  await call('PUT', `/proxies/${enc(PROXY)}`, 204, { body: { name: '🇪🇺 Europe' } })
  const ws = new WebSocket(`${server.url.replace('http', 'ws')}/traffic?token=demo`)
  await new Promise((r) => { ws.once('open', r) })
  const closed = new Promise((r) => { ws.once('close', r); ws.on('error', () => {}) })
  await call('POST', '/restart', 200, { type: 'StatusOkResponse' })
  await closed
  await assert.rejects(raw('GET', '/version'))
  await until(async () => (await raw('GET', '/version')).status === 200, 'back online')
  assert.equal((await config()).mode, 'rule')
  assert.equal(await get('/storage/keep'), 1)
  assert.equal((await proxy(PROXY)).now, '🇪🇺 Europe')
  await until(async () => (await get('/connections')).connections?.length > 0, 'connections return')
})

await test('upgrade core and UI', async () => {
  await call('POST', '/upgrade/ui', 200, { type: 'StatusOkResponse' })
  await call('POST', '/upgrade', 200, { type: 'StatusOkResponse' })
  await until(async () => (await raw('GET', '/version')).json?.version === 'alpha-0d0c0de', 'new version')
  // The new version is visible for a moment before the restart begins.
  await until(async () => server.core.isOffline(), 'restart begins')
  await until(async () => (await raw('GET', '/version')).status === 200, 'back online')
  await call('POST', '/upgrade', 500, { message: /already using latest/ })
})

// --- Failure modes and scale -------------------------------------------------

const control = (body) => call('POST', '/__mock', 200, { auth: false, body })

await test('failure modes 401, offline, slow', async () => {
  await control({ fail: '401' })
  await call('GET', '/version', 401)
  await control({ fail: 'offline' })
  await assert.rejects(raw('GET', '/version'))
  await assert.rejects(listen('/traffic', 1))
  await control({ fail: 'slow' })
  const started = Date.now()
  await call('GET', '/version', 200)
  assert.ok(Date.now() - started >= 2000 / SPEED - 2)
  await control({ fail: '' })
  await call('GET', '/version', 200)
  await assert.rejects(startServer({ port: 0, fail: 'typo' }), /MOCK_FAIL/)
})

await test('no authentication with an empty secret', async () => {
  const main = server
  server = await startServer({ port: 0, secret: '' })
  try {
    await call('GET', '/version', 200, { auth: false })
  } finally {
    await server.close()
    server = main
  }
})

await test('same seed and clock give the same data', async () => {
  const run = () => {
    let clock = 1_790_000_000_000
    const core = createMockCore({ seed: 5, now: () => clock })
    for (let i = 0; i < 30; i++) { clock += 1000; core.tick() }
    return JSON.stringify(core.snapshot())
  }
  assert.equal(run(), run())
})

await test('3000 connections: a tick stays well below its second', async () => {
  let clock = 1_790_000_000_000
  const core = createMockCore({ connections: 3000, now: () => clock })
  const started = performance.now()
  for (let i = 0; i < 20; i++) { clock += 1000; core.tick(); JSON.stringify(core.snapshot()) }
  const perTick = (performance.now() - started) / 20
  assert.ok(core.snapshot().connections.length > 2500)
  assert.ok(perTick < 300, `${perTick.toFixed(0)} ms`)
})

await server.close()

// --- Type check --------------------------------------------------------------

const tsc = join(root, 'node_modules/typescript/bin/tsc')
await test(`${samples.length} captured responses match src/api/types.ts`, async () => {
  assert.ok(existsSync(tsc), 'TypeScript not found: run npm install first')
  const dir = mkdtempSync(join(tmpdir(), 'meridian-selftest-'))
  try {
    const types = join(root, 'src/api/types.ts').replaceAll('\\', '/')
    // Object literals also make the compiler reject fields the types do not know.
    const lines = samples.map(([type, value], i) => `export const s${i}: T.${type} = ${JSON.stringify(value)}`)
    const file = join(dir, 'samples.ts')
    writeFileSync(file, `import type * as T from ${JSON.stringify(types)}\n${lines.join('\n')}\n`)
    execFileSync(process.execPath, [tsc, '--ignoreConfig', '--noEmit', '--strict', '--skipLibCheck', '--allowImportingTsExtensions', '--module', 'esnext', '--moduleResolution', 'bundler', '--target', 'es2022', file], { encoding: 'utf8', stdio: 'pipe' })
  } catch (error) {
    throw new Error((error.stdout || error.message).slice(0, 3000))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

console.log(`\n${passed} passed, ${failures.length} failed`)
process.exit(failures.length ? 1 : 0)
