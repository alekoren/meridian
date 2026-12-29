/**
 * Mock Mihomo core over HTTP and WebSocket. Transport only: the behaviour is in data.mjs.
 *
 *   node mock/server.mjs
 *
 * MOCK_PORT=9090            MOCK_HOST=127.0.0.1
 * MOCK_SECRET=demo          empty string turns authentication off
 * MOCK_CONNECTIONS=80       0 to 3000
 * MOCK_SEED=20261216        same seed, same nodes and rules
 * MOCK_SPEED=1              divides simulated waits, e.g. 20 for fast tests
 * MOCK_RESTART_MS=3000      offline time after a restart
 * MOCK_FAIL=                401 | offline | slow
 *
 * Not part of the real API: POST /__mock {"fail":"offline"|"slow"|"401"|"",
 * "connections":3000} changes these at run time, without authentication.
 */
import http from 'node:http'
import { pathToFileURL } from 'node:url'
import { WebSocketServer } from 'ws'
import { createMockCore, formatLog, isLogLevel, logPasses } from './data.mjs'

const FAILURES = ['', '401', 'offline', 'slow']
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']
const HEADERS = ['content-type', 'authorization', 'origin']
const STREAMS = ['/traffic', '/memory', '/logs', '/connections']
const MAX_BODY = 8 * 1024 * 1024
const MAX_BUFFER = 32 * 1024 * 1024

/** @returns {Promise<{url:string, core:ReturnType<typeof createMockCore>, close:()=>Promise<void>}>} */
export async function startServer(options = {}) {
  const { port = 9090, host = '127.0.0.1', secret = 'demo', seed, connections = 80, speed = 1, restartMs = 3000 } = options
  let failure = options.fail ?? ''
  if (!FAILURES.includes(failure)) throw new Error(`MOCK_FAIL must be one of: 401, offline, slow (got "${failure}")`)

  const core = createMockCore({ seed, connections, speed, restartMs })
  const sockets = new Set()
  const dropSockets = () => sockets.forEach((s) => s.destroy())
  const isDown = () => failure === 'offline' || core.isOffline()
  const lag = async () => {
    if (failure === 'slow') await new Promise((r) => setTimeout(r, (2000 + Math.random() * 4000) / speed))
  }

  const authorised = (req, url, upgrade) => {
    if (failure === '401') return false
    if (!secret) return true
    const token = url.searchParams.get('token')
    if (upgrade && token) return token === secret
    return req.headers.authorization === `Bearer ${secret}`
  }

  const send = (res, status, body, type = 'application/json') => {
    if (res.destroyed) return
    if (body === undefined) res.writeHead(status).end()
    else res.writeHead(status, { 'Content-Type': type }).end(body)
  }
  const sendJson = (res, status, value) => send(res, status, `${JSON.stringify(value)}\n`)

  /**
   * Feeds one stream client. Returns a stop function, or null if the query is invalid.
   * @param {(text:string)=>void} write
   */
  function openStream(path, query, write) {
    const put = (value) => write(JSON.stringify(value))
    if (path === '/traffic') return core.on('tick', () => put(core.traffic()))
    if (path === '/memory') {
      let first = true
      return core.on('tick', () => {
        const value = core.memory()
        put(first ? { ...value, inuse: 0 } : value)
        first = false
      })
    }
    if (path === '/logs') {
      const level = query.get('level') || 'info'
      if (!isLogLevel(level)) return null
      const structured = query.get('format') === 'structured'
      return core.on('log', (event) => {
        if (logPasses(event.level, level)) put(formatLog(event, structured))
      })
    }
    const raw = query.get('interval')
    const interval = raw ? Number(raw) : 1000
    if (!Number.isInteger(interval) || interval <= 0) return null
    put(core.snapshot())
    const timer = setInterval(() => put(core.snapshot()), interval)
    return () => clearInterval(timer)
  }

  async function readBody(req) {
    const chunks = []
    let size = 0
    for await (const chunk of req) {
      size += chunk.length
      if (size > MAX_BODY) throw new Error('body too large')
      chunks.push(chunk)
    }
    return Buffer.concat(chunks).toString('utf8')
  }

  function control(res, body) {
    let value
    try {
      value = JSON.parse(body)
    } catch {
      return sendJson(res, 400, { message: 'Body invalid' })
    }
    if (value.fail !== undefined) {
      if (!FAILURES.includes(String(value.fail))) return sendJson(res, 400, { message: 'unknown failure mode' })
      failure = String(value.fail)
      // Existing streams must notice too, but let this response out first.
      if (failure === '401' || failure === 'offline') {
        const open = [...sockets]
        res.on('finish', () => setTimeout(() => open.forEach((socket) => socket.destroy()), 20))
      }
    }
    if (value.connections !== undefined) core.setConnectionTarget(value.connections)
    return sendJson(res, 200, { fail: failure })
  }

  /** Adds CORS headers. Returns true if this was a preflight, which is then finished. */
  function applyCors(req, res) {
    const { origin } = req.headers
    const wanted = req.headers['access-control-request-method']
    res.setHeader('Vary', 'Origin')
    if (origin === undefined) return false
    if (req.method !== 'OPTIONS' || !wanted) {
      res.setHeader('Access-Control-Allow-Origin', '*')
      return false
    }
    const asked = (req.headers['access-control-request-headers'] ?? '').split(',').map((h) => h.trim()).filter(Boolean)
    if (METHODS.includes(wanted.toUpperCase()) && asked.every((h) => HEADERS.includes(h.toLowerCase()))) {
      res.setHeader('Access-Control-Allow-Origin', '*')
      res.setHeader('Access-Control-Allow-Methods', wanted.toUpperCase())
      if (asked.length) res.setHeader('Access-Control-Allow-Headers', asked.join(', '))
      if (req.headers['access-control-request-private-network'] === 'true') res.setHeader('Access-Control-Allow-Private-Network', 'true')
      res.setHeader('Access-Control-Max-Age', '300')
    }
    res.writeHead(200).end()
    return true
  }

  async function onRequest(req, res) {
    const url = new URL(req.url, 'http://mock')
    if (url.pathname === '/__mock') {
      if (applyCors(req, res)) return
      if (req.method !== 'POST') return send(res, 405, '')
      return control(res, await readBody(req))
    }
    if (isDown()) return req.socket.destroy()
    if (applyCors(req, res)) return
    if (!authorised(req, url, false)) return sendJson(res, 401, { message: 'Unauthorized' })
    await lag()

    if (req.method === 'GET' && STREAMS.includes(url.pathname) && url.pathname !== '/connections') {
      const stop = openStream(url.pathname, url.searchParams, (text) => res.write(`${text}\n`))
      if (!stop) return sendJson(res, 400, { message: 'Body invalid' })
      res.on('close', stop)
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.flushHeaders()
      return
    }

    const body = req.method === 'GET' ? null : await readBody(req)
    const result = await core.handle({ method: req.method, path: url.pathname, query: url.searchParams, body })
    if (result.networkError || isDown()) return req.socket.destroy()
    if (result.raw !== undefined) return send(res, result.status, result.raw, result.contentType)
    if (result.json !== undefined) return sendJson(res, result.status, result.json)
    send(res, result.status)
  }

  const server = http.createServer((req, res) => {
    onRequest(req, res).catch((error) => {
      if (!res.headersSent && !res.destroyed) sendJson(res, 500, { message: String(error.message ?? error) })
    })
  })
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })

  const wss = new WebSocketServer({ noServer: true })
  server.on('upgrade', async (req, socket, head) => {
    socket.on('error', () => {})
    if (isDown()) return socket.destroy()
    const url = new URL(req.url, 'http://mock')
    const refuse = (status, text, message) => {
      const body = `${JSON.stringify({ message })}\n`
      socket.end(`HTTP/1.1 ${status} ${text}\r\nContent-Type: application/json\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n${body}`)
    }
    if (!authorised(req, url, true)) return refuse(401, 'Unauthorized', 'Unauthorized')
    if (!STREAMS.includes(url.pathname)) return refuse(404, 'Not Found', 'Resource not found')
    if (url.pathname === '/logs' && !isLogLevel(url.searchParams.get('level') || 'info')) return refuse(400, 'Bad Request', 'Body invalid')
    await lag()
    if (socket.destroyed || isDown()) return socket.destroy()
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.on('error', () => {})
      const stop = openStream(url.pathname, url.searchParams, (text) => {
        // Skip frames for a client that cannot keep up instead of growing memory.
        if (ws.readyState === ws.OPEN && ws.bufferedAmount < MAX_BUFFER) ws.send(text)
      })
      if (stop) ws.on('close', stop)
      else ws.terminate()
    })
  })

  core.on('restart', dropSockets)

  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, host, resolve)
  })
  const ticker = setInterval(() => core.tick(1), 1000)

  return {
    url: `http://${host}:${server.address().port}`,
    core,
    close: () => new Promise((resolve) => {
      clearInterval(ticker)
      server.close(() => resolve())
      dropSockets()
    }),
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { env } = process
  const number = (key, fallback) => {
    const value = env[key] ? Number(env[key]) : fallback
    if (!Number.isFinite(value) || value < 0) throw new Error(`${key} must be a non-negative number`)
    return value
  }
  try {
    const secret = env.MOCK_SECRET ?? 'demo'
    const { url } = await startServer({
      port: number('MOCK_PORT', 9090), host: env.MOCK_HOST || '127.0.0.1', secret,
      seed: number('MOCK_SEED', 20261216), connections: number('MOCK_CONNECTIONS', 80),
      speed: number('MOCK_SPEED', 1) || 1, restartMs: number('MOCK_RESTART_MS', 3000), fail: env.MOCK_FAIL ?? '',
    })
    console.log(`Mock core on ${url}  secret: "${secret}"  failure mode: ${env.MOCK_FAIL || 'none'}`)
  } catch (error) {
    console.error(error.message)
    process.exit(1)
  }
}
