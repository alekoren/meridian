# Mihomo external controller API reference

Reference for Meridian. Behaviour was read from the source, not from a running router.

- Target: MetaCubeX/mihomo Alpha commit `148bb6b` (16 Dec 2026). All `file:line` evidence is at that commit.
- Latest stable: `v1.19.36` (24 Dec 2026). A diff of `hub/`, `tunnel/statistic`, `adapter/outboundgroup`, `adapter/provider`, `rules/` and `component/updater` shows **no API difference** from 148bb6b. Stable only adds the strings `Naive` (adapter and inbound type).
- mihomo is GPL-3.0. This file describes behaviour and contains no copied code.
- Items marked (inferred) follow from reading code but have not been observed on a live core.

## Contents

1. [Ten things to know first](#ten-things-to-know-first)
2. [Transport, auth, CORS](#transport-auth-cors)
3. [Endpoint table](#endpoint-table)
4. [Streams](#streams)
5. [Connections](#connections)
6. [Proxies and groups](#proxies-and-groups)
7. [Providers](#providers)
8. [Rules](#rules)
9. [Configs](#configs)
10. [DNS and caches](#dns-and-caches)
11. [Storage](#storage)
12. [Restart and upgrades](#restart-and-upgrades)
13. [What persists](#what-persists)
14. [Not possible via the API](#not-possible-via-the-api)
15. [Version differences](#version-differences)

## Ten things to know first

1. **No PATCH /configs change survives a restart.** It is memory only.
2. **A PUT /configs payload is never written to disk.** It is lost on restart.
3. PATCH silently ignores unknown fields and still returns 204. Always re-read `GET /configs` afterwards.
4. Sending `tun` without `enable` turns TUN **off**. Always send `enable`.
5. `GET /group/{name}/delay` **unpins** url-test and fallback groups unless `keep-fixed=true` is sent.
6. `GET /proxies` does not contain provider nodes. Merge it with `GET /providers/proxies`.
7. `connections` is `null`, not `[]`, when there are none. Ports are strings.
8. `POST /upgrade/ui` empties the dashboard folder and downloads `external-ui-url`, which defaults to a different dashboard.
9. Selecting a node does not close connections already using the old node.
10. The config file cannot be read through the API.

## Transport, auth, CORS

Base URL is `external-controller` (commonly port 9090), optionally also TLS, a unix socket or a Windows named pipe. All bodies are JSON unless noted.

### Auth

| Case | Rule | Evidence |
|---|---|---|
| Secret empty | No authentication on any route | hub/route/server.go:120 |
| HTTP | `Authorization: Bearer <secret>`; `Bearer` is case-sensitive | hub/route/server.go:336-365 |
| WebSocket | `?token=<secret>`, honoured only when the request has `Upgrade: websocket` | hub/route/server.go:340 |
| Streams over plain HTTP | Must use the header; `?token=` is ignored | same |
| Failure | 401 `{"message":"Unauthorized"}` | hub/route/errors.go |
| Unix socket, named pipe | Never ask for a secret | hub/route/server.go:290, 321 |

URL-encode the token. A browser cannot read the 401 of a rejected WebSocket: it only sees close code 1006. Call `GET /version` to tell a wrong secret from an unreachable core.

Outside authentication, even with a secret set:

- `/ui` (307 to `/ui/`) and `/ui/*`, if `external-ui` is set (server.go:146-154). It is a plain file server with no SPA fallback, so **use hash routing and relative asset URLs**.
- The DoH endpoint, if `external-doh-server` is a path (server.go:155-157).
- `/debug/pprof/*` and `PUT /debug/gc`, if the log level was `debug` when the API server started (server.go:108-118). Worth a warning in the UI.

### CORS and private network access

`external-controller-cors` defaults: `allow-origins: ["*"]`, `allow-private-network: true` (config/config.go:603-606). Applied at server.go:82-90.

- Methods GET, POST, PUT, PATCH, DELETE. Request headers `Content-Type`, `Authorization`. Preflight cached 300 s.
- Preflight is answered 200 before authentication. A disallowed origin also gets 200, but without `Access-Control-Allow-Origin`.
- `Access-Control-Allow-Private-Network: true` is sent only if the preflight asks for it and the option is on.
- The WebSocket upgrade is not protected by CORS. Only the secret protects it.
- Other request headers fail preflight. Do not send custom headers.
- An HTTPS page cannot normally call an HTTP core (browser mixed-content rule). Serving Meridian from `/ui/` avoids CORS and mixed content.
- With an empty secret and the default `*`, any website open in a LAN browser can control the core. Warn the user.

### Errors and encoding

Errors are `{"message": string}`, except chi's own 404 for unknown routes and 405, which are not JSON. Fixed messages: `Unauthorized`, `Body invalid`, `Forbidden`, `Resource not found`, `Timeout`. Everything else is a raw Go error string.

Path parameters are URL-decoded (hub/route/common.go:21-27), so use `encodeURIComponent` for names. 204 responses have no body: do not call `.json()` on them.

## Endpoint table

Danger: none = read only; low = easily reversed; medium = interrupts some traffic or state; high = can cut the network or replace software.

| Method and path | Success | Errors | Danger | Evidence (hub/route) |
|---|---|---|---|---|
| GET `/` | 200 `{"hello":"mihomo"}` | 401 | none | server.go:367 |
| GET `/version` | 200 `{meta:true,version}` | 401 | none | server.go:572 |
| GET, WS `/traffic` | stream | 401 | none | server.go:371 |
| GET, WS `/memory` | stream | 401 | none | server.go:417 |
| GET, WS `/logs` | stream | 400, 401 | none | server.go:482 |
| GET, WS `/connections` | snapshot or stream | 401 | none | connections.go:24 |
| DELETE `/connections` | 204 | | medium | connections.go:81 |
| DELETE `/connections/{id}` | 204, also for unknown id | | low | connections.go:73 |
| GET `/proxies` | 200 | | none | proxies.go:62 |
| GET `/proxies/{name}` | 200 | 404 | none | proxies.go:69 |
| PUT `/proxies/{name}` | 204 | 400, 404 | low | proxies.go:74 |
| DELETE `/proxies/{name}` | 204 | 400, 404 | low | proxies.go:150 |
| GET `/proxies/{name}/delay` | 200 `{delay}` | 400, 404, 503, 504 | none | proxies.go:106 |
| GET `/group` | 200 | | none | groups.go:31 |
| GET `/group/{name}` | 200 | 404 | none | groups.go:43 |
| GET `/group/{name}/delay` | 200 map | 400, 404, 504 | **low: unpins** | groups.go:53 |
| GET `/providers/proxies` | 200 | | none | provider.go:40 |
| GET `/providers/proxies/{p}` | 200 | 404 | none | provider.go:47 |
| PUT `/providers/proxies/{p}` | 204 | 404, 503 | low | provider.go:52 |
| GET `/providers/proxies/{p}/healthcheck` | 204 | 404 | none | provider.go:62 |
| GET `/providers/proxies/{p}/{name}` | 200 | 404 | none | provider.go:34 |
| GET `/providers/proxies/{p}/{name}/healthcheck` | 200 `{delay}` | as delay | none | provider.go:35 |
| GET `/providers/rules` | 200 | | none | provider.go:123 |
| PUT `/providers/rules/{name}` | 204 | 404, 503 | low | provider.go:130 |
| GET `/rules` | 200 | | none | rules.go:42 |
| PATCH `/rules/disable` | 204 | 400 | medium | rules.go:76 |
| GET `/configs` | 200 | | none, but may contain secrets | configs.go:134 |
| PATCH `/configs` | 204 | 400 | **high** (ports, TUN, allow-lan) | configs.go:334 |
| PUT `/configs` | 204 | 400 | **high** | configs.go:405 |
| POST `/configs/geo` | 204 | 500 | medium | configs.go:456 |
| GET `/dns/query` | 200 | 400, 500 | none | dns.go:22 |
| POST `/cache/fakeip/flush` | 204 | 400 | medium | cache.go:18 |
| POST `/cache/dns/flush` | 204 | | low | cache.go:28 |
| GET `/storage/{key}` | 200 JSON or `null` | | none | storage.go:22 |
| PUT `/storage/{key}` | 204 | 400, 413 | low | storage.go:33 |
| DELETE `/storage/{key}` | 204 | | low | storage.go:55 |
| POST `/restart` | 200 `{"status":"ok"}` | 500 | **high** | restart.go:24 |
| POST `/upgrade` | 200 `{"status":"ok"}` | 500 | **high** | upgrade.go:25 |
| POST `/upgrade/ui` | 200 `{"status":"ok"}` | 500 | **high for Meridian** | upgrade.go:55 |
| POST `/upgrade/geo` | 204 | 500 | medium | upgrade.go:15 |
| GET, POST `<external-doh-server>` | 200 DNS wire format | 405, 500 | none | doh.go:18 |
| `/debug/*` | pprof | | exposes internals | server.go:108 |

401 applies to every authenticated route. Embedded builds (Android) remove PUT and PATCH `/configs`, `/configs/geo`, `/rules/disable`, `/restart`, `/upgrade` and `/upgrade/geo`; treat 404 or 405 there as "not supported".

## Streams

`/traffic`, `/memory`, `/logs` and `/connections` upgrade to WebSocket. The first three also stream newline-delimited JSON over plain HTTP; plain `GET /connections` returns one snapshot. The server sends one JSON object per text frame, no pings, and does not read client frames (inferred). Detect a dead link by the absence of messages on `/traffic`.

### /traffic

One message per second, the first after about 1 s: `{up, down, upTotal, downTotal}`. `up` and `down` are bytes in the last second; totals are bytes since core start (server.go:371-415).

### /memory

One message per second: `{inuse, oslimit}` in bytes. The first `inuse` is always 0: ignore it. `oslimit` is always 0 (server.go:417-465).

### /logs

| Query | Values | Default |
|---|---|---|
| `level` | `debug`, `info`, `warning`, `error`, `silent` | `info` |
| `format` | `structured` | plain |

- `level` is a minimum level, matched in lower case. `warn` is invalid: 400 `Body invalid`.
- Plain: `{type, payload}`, where `type` is `debug`, `info`, `warning` or `error`.
- Structured: `{time, level, message, fields}`. `time` is `HH:MM:SS` router-local with no date, stamped on sending. Here warning is spelled **`warn`**. `fields` is always an empty array. (server.go:482-570)
- There is no history: a client only sees lines produced after it connects.
- Each client has a 1024-line buffer; overflow is dropped silently.
- The stream does not depend on the configured `log-level`. Debug lines can be streamed without a PATCH, even when `log-level` is `silent`.

Useful line shapes (tunnel/tunnel.go:636-657):

```
[TCP] 192.168.1.20:51544 --> video.example.com:443 match RuleSet(streaming) using Streaming[Node A]
[UDP] 192.168.1.20:51544 --> 203.0.113.9:443 match Match using Final[Node A]
[TCP] dial Streaming (match RuleSet/streaming) 192.168.1.20:51544 --> video.example.com:443 error: i/o timeout
```

## Connections

`GET /connections`, or WS `/connections?interval=<ms>` (default 1000). The first WS snapshot is immediate; every message is a full snapshot, not a delta. Send a positive integer `interval`: a non-integer fails after the upgrade, and zero or less would panic the ticker (connections.go:24-71).

```jsonc
{
  "downloadTotal": 123456,
  "uploadTotal": 7890,
  "memory": 45678592,        // last value measured by /memory; 0 or stale if nobody asked
  "connections": [ /* or null */ {
    "id": "uuid",
    "metadata": { /* below */ },
    "upload": 1200, "download": 34000,        // bytes since open
    "start": "2026-12-29T10:00:00.123+05:00",
    "chains": ["Node A", "Auto", "Streaming"],     // node first, outermost group last
    "providerChains": ["provider-1", "", ""],      // same order; "" = not from a provider
    "rule": "RuleSet", "rulePayload": "streaming"
  }]
}
```

Evidence: tunnel/statistic/manager.go:84-129, tunnel/statistic/tracker.go:24-34. Reverse `chains` for display. There is no speed field: compute it from two snapshots. A connection that opens and closes between snapshots is never seen.

Metadata (constant/metadata.go:190-220):

| Field | Type | Notes |
|---|---|---|
| `network` | string | `tcp`, `udp` |
| `type` | string | Inbound type: `Tun`, `TProxy`, `Redir`, `HTTP`, `HTTPS`, `Socks5`, `Inner` (the core itself) and others |
| `sourceIP`, `destinationIP` | string | `""` if unknown. `destinationIP` is often empty for domain targets |
| `sourcePort`, `destinationPort`, `inboundPort` | **string** | |
| `sourceGeoIP`, `destinationGeoIP` | string[] or null | Filled only if a rule needed the lookup |
| `sourceIPASN`, `destinationIPASN` | string | same |
| `inboundIP`, `inboundName`, `inboundUser` | string | |
| `host` | string | Domain, `""` if unknown |
| `sniffHost` | string | Domain found by the sniffer |
| `dnsMode` | string | `normal`, `fake-ip`, `redir-host`, `hosts` |
| `uid`, `dscp` | number | |
| `process`, `processPath` | string | Only for processes on the router itself |
| `rematchName`, `specialProxy`, `specialRules` | string | |
| `remoteDestination` | string | Address of the node actually dialled |

No MAC address or hostname. Display name order: `host`, `sniffHost`, `destinationIP`.

`DELETE /connections` closes everything, including the sockets of active downloads and calls. Applications normally reconnect.

## Proxies and groups

### GET /proxies

`{proxies: Record<name, Proxy>}`. It holds built-ins, nodes from the config's own `proxies:` section, and groups. **Provider nodes are absent** (proxies.go:62-67 with config/config.go:882-1001).

- Built-ins: `DIRECT`, `REJECT`, `REJECT-DROP`, `COMPATIBLE`, `PASS`, `PASS-RULE` (config.go:895-900).
- **Order:** the map has no order. The auto-created `GLOBAL` selector has `all` = `DIRECT`, `REJECT`, static nodes, then groups **in config order** (config.go:901-993). Use it to sort groups. If the user defines a custom `GLOBAL`, this does not hold.

Common fields (adapter/adapter.go:136-162; adapter/outbound/base.go:128):

| Field | Notes |
|---|---|
| `name`, `type` | |
| `id` | Nodes only |
| `alive` | From the last test of any URL; `true` before the first test |
| `history` | Up to 10 `{time, delay}`, oldest first. `delay: 0` means the test failed |
| `extra` | `Record<testUrl, {alive, history}>`, one entry per URL tested |
| `udp`, `uot`, `xudp`, `tfo`, `mptcp`, `smux` | Capability booleans |
| `interface`, `routing-mark`, `provider-name`, `dialer-proxy` | `""` or 0 if unset |

For a node inside a group, prefer `extra[group.testUrl]`, then `history`.

### Group fields

| Field | Selector | URLTest | Fallback | LoadBalance |
|---|---|---|---|---|
| `all`, `hidden`, `icon`, `emptyFallback`, `testUrl` | yes | yes | yes | yes |
| `now` | yes | yes | yes | **no** |
| `fixed` | no | yes | yes | **no** |
| `expectedStatus` | no | yes | yes | yes |

- `fixed` is `""` when automatic.
- A Selector's `testUrl` is `""` when it equals the core default, `https://www.gstatic.com/generate_204` (outboundgroup/selector.go:61-66).
- `expectedStatus` is `*` by default; ranges look like `200/204/401-429`.
- An empty group reports `all: [emptyFallback]`, `COMPATIBLE` by default, which behaves as direct. With `REJECT` the group blocks (groupbase.go:226-228).
- `Relay` groups no longer exist.
- `GET /group` returns `{proxies: Group[] | null}` in random order.
- Not exposed: tolerance, interval, filter, `use`, load-balance strategy or current node, and node server or port.

### PUT /proxies/{name}

Body `{"name": "<member>"}`. 204. Works for Selector, URLTest and Fallback; for the last two it sets `fixed`.

- 400 `Body invalid`; `Must be a Selector` (LoadBalance or a node); `Selector update error: ...` (not a member). 404 for an unknown group.
- Existing connections stay on the old node. To move them, delete the connections whose `chains` include the group.
- URLTest with a dead pinned node uses the fastest node while `fixed` stays set. Fallback clears `fixed` when the pinned node is dead. Pinning a dead node in a Fallback runs a test first, up to 5 s.
- Saved in cache.db when `profile.store-selected` is on (default; config.go:583).

`DELETE /proxies/{name}` returns URLTest or Fallback to automatic. 400 for other types.

### GET /proxies/{name}/delay

| Query | Notes |
|---|---|
| `url` | Required in practice: empty gives 503 |
| `timeout` | Required, ms, 1 to 32767, otherwise 400 |
| `expected` | Status ranges, optional |

200 `{delay}`; 504 `{"message":"Timeout"}`; 503 `{"message":"An error occurred in the delay test"}`. The result is recorded in `history`. If the reply has an unexpected status, the call can still return 200 while history records a failure: re-read the proxy (adapter.go:166-284).

### GET /group/{name}/delay

Same query plus `keep-fixed=true`; `timeout` may exceed 32767. Returns `Record<name, delay>` with **only the successful** members: a missing name means failed. If all fail: 504 `get delay: all proxies timeout`.

- **Clears the pin** of URLTest and Fallback unless `keep-fixed=true` (groups.go:78-83). v1.19.35 and older ignore this option, so re-pin afterwards there.
- URLTest ignores the `url` query and uses its own (urltest.go:191-193).
- All members are tested at once, with no concurrency limit. Heavy on a router for large groups.

## Providers

### GET /providers/proxies

`{providers: Record<name, ProxyProvider>}`: `name`, `type: "Proxy"`, `vehicleType` (`HTTP`, `File`, `Inline`, `Compatible`), `proxies` (full objects), `testUrl`, `expectedStatus`, `updatedAt`, `subscriptionInfo?` (adapter/provider/provider.go:35-44).

- **Hide `vehicleType: "Compatible"`**: these are synthetic, one per group with a `proxies` list, plus the reserved `default` holding everything (config.go:976-978). Their `updatedAt` is `0001-01-01T00:00:00Z`.
- `subscriptionInfo` keys are capitalised: `Upload`, `Download`, `Total`, `Expire`. Bytes and unix seconds. `Expire: 0` or `Total: 0` normally means none or unlimited. Present only if an HTTP provider sent the header.
- The subscription URL is not exposed.

`PUT /providers/proxies/{p}` re-downloads and waits: 204, or 503 with the reason. On failure the old nodes stay. `GET .../healthcheck` tests every node (10 at a time), waits, and returns 204 with no data: re-read the provider.

### GET /providers/rules

`{providers: Record<name, RuleProvider>}`: `name`, `type: "Rule"`, `behavior` (`Domain`, `IPCIDR`, `Classical`), `format` (`YamlRule`, `TextRule`, `MrsRule`, `""` for inline), `ruleCount`, `vehicleType`, `updatedAt`, `payload?` (inline only). Contents of other providers cannot be read. `PUT /providers/rules/{name}` updates. There is no GET for one rule provider.

## Rules

`GET /rules` returns `{rules: Rule[]}` in evaluation order:

```jsonc
{ "index": 0, "type": "DomainSuffix", "payload": "example.com", "proxy": "Streaming", "size": -1,
  "extra": { "disabled": false, "hitCount": 12, "hitAt": "2026-12-29T10:00:00Z",
             "missCount": 340, "missAt": "2026-12-29T10:00:01Z" } }
```

- `size` is the entry count for `GeoIP` and `GeoSite`, otherwise -1. For `RuleSet`, look up `ruleCount` by payload.
- Never hit: `hitAt` is the 1970 epoch, not null.
- `missCount` counts evaluations that did not match, so early rules have huge values.
- `Match` has an empty payload. For `SubRules`, `proxy` is a sub-rule name; sub-rules are not listed.
- Counters and flags live in memory (rules/wrapper/wrapper.go:10-68).

`PATCH /rules/disable`, body `{"3": true, "7": false}` (index to disabled). 204. Unknown indices are ignored. **Lost on reload or restart**, and indices shift if the config changes: re-read `/rules` before writing. Disabling `Match` leaves unmatched traffic to go direct, so require confirmation. Existing connections are not re-evaluated.

Rules cannot be added, edited or reordered.

## Configs

### GET /configs

Runtime values, not the file (config/config.go:48-99; hub/executor/executor.go:129-184):

`port`, `socks-port`, `redir-port`, `tproxy-port`, `mixed-port`, `tun`, `tuic-server`, `ss-config`, `vmess-config`, `authentication` (user names only, or null), `skip-auth-prefixes`, `lan-allowed-ips`, `lan-disallowed-ips`, `allow-lan`, `bind-address`, `inbound-tfo`, `inbound-mptcp`, `mode`, `unified-delay`, `log-level`, `ipv6`, `interface-name`, `routing-mark`, `geox-url`, `geo-auto-update`, `geo-update-interval`, `geodata-mode`, `geodata-loader`, `geosite-matcher`, `tcp-concurrent`, `find-process-mode`, `sniffing`, `global-ua`, `etag-support`, `keep-alive-idle`, `keep-alive-interval`, `disable-keep-alive`.

**Sensitive:** `tuic-server` can hold tokens, users and a private key; `ss-config` and `vmess-config` can hold credentials. Redact them in debug exports. Ports show the actual listeners, so a port that failed to bind reads 0 (listener/listener.go:657).

### PATCH /configs

Accepted and applied (configs.go:36-60, 334-403):

| Field | Type | Effect |
|---|---|---|
| `mode` | `rule`, `global`, `direct` | New connections only |
| `log-level` | `debug` ... `silent` | Core's own output; not the `/logs` stream |
| `allow-lan`, `bind-address` | boolean, string | Rebinds the proxy ports |
| `port`, `socks-port`, `redir-port`, `tproxy-port`, `mixed-port` | number | Rebinds; 0 turns it off |
| `tun` | object | Merged over the current value. **`enable` is required** |
| `tuic-server` | object | Same `enable` trap |
| `ss-config`, `vmess-config` | string | |
| `skip-auth-prefixes`, `lan-allowed-ips`, `lan-disallowed-ips` | CIDR[] | |
| `ipv6`, `sniffing`, `tcp-concurrent` | boolean | |
| `find-process-mode` | `strict`, `always`, `off` | |
| `interface-name` | string | Outbound interface |

- **Ignored with 204:** `unified-delay`, `dns`, `hosts`, `secret`, `external-*`, `routing-mark`, `geo*`, `global-ua`, `keep-alive*`, `rules`, `proxies`, `profile`, `sniffer`. `tcptun-config` and `udptun-config` are parsed but never applied.
- `tun` subset: no `inet4-address`, `exclude-src-port*`, `exclude-dst-port*` or `disable-icmp-forwarding` (configs.go:62-116).
- 400 `Body invalid` for bad JSON, a wrong type or an unknown enum; nothing is applied.
- 204 does not prove success. A port conflict or TUN failure is only logged (listener.go:107-139, 498-535). Re-read and compare.
- `sniffing: true` does nothing if the sniffer is off in the config (tunnel/tunnel.go:151-157).
- Setting `tproxy-port` or `redir-port` to 0, or turning TUN off, can cut the whole LAN if firewall rules still point at the core.

### PUT /configs

`PUT /configs?force=true|false`, body `{"path": "...", "payload": "..."}` (configs.go:405-454).

| Body | Result |
|---|---|
| `{"payload": "<yaml>"}` | Applies this text. Wins over `path`. **Not saved** |
| `{"path": "/abs/file.yaml"}` | Applies that file. Must be absolute and in the home directory or `SAFE_PATHS` (constant/path.go:87-118) |
| `{}` | Reloads the core's current config file. Use this for "Reload". No body at all is 400 |

- 204 after everything has loaded; blocks while providers download, so allow a timeout of a minute or more. Parse error: 400 with a useful message, and the running config stays. There is no validate-only mode.
- `force=false` leaves ports, `allow-lan`, `bind-address`, LAN IP lists and skip-auth unchanged. `force=true` applies them (executor.go:186-208). Mode, TUN and general settings are always reapplied, so earlier PATCHes to them are lost.
- Rebuilds groups and rules: delay history, rule counters and disabled flags reset. Saved selections are restored. Connections via providers are closed (adapter/provider/provider.go:152-177).
- **Does not** re-create the API server: `secret`, `external-controller`, CORS, `external-ui` and the DoH path need a restart (hub/hub.go:55-83).
- If `iptables.enable` is set and fails, the process exits (executor.go:478-484).

## DNS and caches

`GET /dns/query?name=example.com&type=A` (`type` defaults to `A`, upper case).

```jsonc
{ "Status": 0, "Question": [{ "Name": "example.com.", "Qtype": 1, "Qclass": 1 }],
  "TC": false, "RD": true, "RA": true, "AD": false, "CD": false,
  "Answer": [{ "name": "example.com.", "type": 1, "TTL": 300, "data": "192.0.2.10" }] }
```

- `Answer`, `Authority`, `Additional` appear only when non-empty.
- NXDOMAIN is **200 with `Status: 3`**. 400 `invalid query type`. 500 `DNS section is disabled`, or for example `all DNS requests failed, first error: ...`. Timeout 5 s.
- Uses the resolver directly, so it shows real addresses, not the fake IP a client receives. It does not say which upstream answered.

`POST /cache/fakeip/flush`: clients holding old fake IPs in their own DNS cache can fail until it expires. `POST /cache/dns/flush`: harmless; runs in the background.

## Storage

`/storage/{key}` holds any JSON value in the core's cache.db and survives restarts (component/profile/cachefile/storage.go). Good for sharing Meridian settings between browsers.

- GET of a missing key: 200 `null`.
- PUT: 204; 400 for invalid JSON; 413 `payload exceeds 1MB limit`.
- A key over 64 bytes is **silently not stored**, still 204.
- 1 MB in total across all keys; the oldest are evicted silently. Shared with other dashboards: use one prefixed key such as `meridian.settings`. Keys cannot be listed.
- Any holder of the secret can read it. Do not store secrets.
- cache.db sits on router flash: debounce writes.

## Restart and upgrades

### POST /restart

200 is sent first, then the core shuts down and re-executes with the same arguments. All connections drop. PATCH changes and applied payloads are lost. If the config file has since become invalid, **the core will not come back**, and neither will the dashboard. Poll `GET /version` until it answers.

### POST /upgrade

`?channel=release|alpha` (anything else: stay on the current channel), `?force=true`. Downloads a binary from GitHub, copies the old one to `meta-backup/` beside it, replaces it, answers 200, then restarts. If current: 500 `update error: already using latest version ...`, which is not a failure to the user. Allow over 90 s. On router firmware this bypasses the package manager and may not fit on flash. There is no dry run and no rollback endpoint (component/updater/update_core.go:83-174).

### POST /upgrade/ui

Deletes everything in the UI folder, then installs the archive at `external-ui-url` (component/updater/update_ui.go:115-150). The default is **metacubexd**, so this replaces Meridian unless the config points to Meridian's archive. The API does not reveal `external-ui-url`. Do not offer this button without that explanation.

### POST /upgrade/geo and POST /configs/geo

Same handler. Downloads geo databases and waits: 204, or 500 (for example `GEO database is updating, skip`).

## What persists

| Change | Core restart | Reload (PUT) |
|---|---|---|
| PATCH `/configs`: mode, log-level, tun, other general settings | lost | lost |
| PATCH `/configs`: ports, allow-lan, bind-address, IP lists | lost | kept if `force=false` |
| PUT `/configs` payload | **lost** | replaced |
| Selected or pinned node | kept (cache.db, `store-selected`) | kept |
| Disabled rules, hit counters | lost | lost |
| Delay history | lost | lost |
| Provider downloads, subscription info | kept on disk | kept |
| Fake-IP mapping | kept only with `store-fake-ip` | kept |
| `/storage` | kept | kept |
| Traffic totals | reset | kept |

To make a change permanent the user must edit the config file on the router. Meridian should offer the matching YAML snippet to copy.

## Not possible via the API

- Read, download, write or validate the config file; read or change `secret`.
- Make a PATCH or a payload permanent.
- See current DNS, hosts, sniffer or profile settings.
- Add, edit or reorder rules, groups or nodes; list sub-rules.
- Read rule provider contents (except inline), subscription URLs, or node addresses and credentials.
- Read past logs, closed connections, a DNS query log, or traffic history. The browser must collect these while open.
- Know device names or MAC addresses. The user must label IPs.
- Know the load-balance strategy or the node currently used.
- Read uptime, CPU, disk or router information.
- Check for a new core version without upgrading. The browser may ask GitHub itself.
- List or enumerate storage keys.
- Cancel a delay test or provider update.

## Version differences

Checked by looking for each feature in tagged sources. "Seen in" is the earliest checked tag that has it; the exact release may be slightly earlier where tags were skipped.

| Feature | Seen in | Absent in |
|---|---|---|
| `/cache/dns/flush` | v1.19.12 | v1.19.10 |
| `/upgrade?channel=` | v1.19.14 | v1.19.12 |
| `/traffic` totals, `providerChains`, `provider-name` | v1.19.18 | v1.19.17 |
| `/rules/disable`, `extra` counters | v1.19.19 | v1.19.18 |
| `/storage` | v1.19.24 | v1.19.21 |
| `emptyFallback`, `rematchName`, `tun.icmp-timeout` | v1.19.28 | v1.19.24 |
| `keep-fixed` on group delay | v1.19.36, and 148bb6b | v1.19.35 |

Detect features by response shape rather than by parsing the version. Alpha versions look like `alpha-148bb6b`.
