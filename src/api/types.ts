/**
 * Types for the Mihomo external controller API.
 *
 * Target: Alpha 148bb6b; also valid for stable v1.19.36. See docs/API.md.
 * Fields marked "since" are optional because older cores omit them.
 * Types only: no runtime code in this file.
 */

/** Keeps autocompletion for known strings while accepting values from newer cores. */
export type OpenString<T extends string> = T | (string & {})

/** RFC 3339 timestamp, possibly with nanoseconds and a zone offset. */
export type Timestamp = string

/** Go's zero time, used by synthetic providers. */
export type ZeroTimestamp = '0001-01-01T00:00:00Z'

// --- Errors and system -------------------------------------------------------

export interface ApiErrorBody {
  message: string
}

export type KnownApiErrorMessage =
  | 'Unauthorized'
  | 'Body invalid'
  | 'Forbidden'
  | 'Resource not found'
  | 'Timeout'

/** GET / */
export interface HelloResponse {
  hello: string
}

/** GET /version */
export interface VersionResponse {
  meta: boolean
  /** For example "v1.19.36" or "alpha-148bb6b". */
  version: string
}

/** POST /restart, POST /upgrade, POST /upgrade/ui */
export interface StatusOkResponse {
  status: 'ok'
}

export type UpgradeChannel = 'release' | 'alpha'

/** POST /upgrade */
export interface UpgradeQuery {
  /** Omit to stay on the current channel. */
  channel?: UpgradeChannel
  force?: boolean
}

// --- Streams -----------------------------------------------------------------

/** One message per second on /traffic. */
export interface TrafficMessage {
  /** Bytes in the last second. */
  up: number
  down: number
  /** Bytes since core start. Since v1.19.18. */
  upTotal?: number
  downTotal?: number
}

/** One message per second on /memory. */
export interface MemoryMessage {
  /** Bytes. The first message is always 0. */
  inuse: number
  /** Always 0. */
  oslimit: number
}

/** Value of `log-level` and of the /logs `level` query. */
export type LogLevel = 'debug' | 'info' | 'warning' | 'error' | 'silent'

/** Level of a plain log line. */
export type PlainLogType = Exclude<LogLevel, 'silent'>

/** Level of a structured log line: note "warn" instead of "warning". */
export type StructuredLogLevel = 'debug' | 'info' | 'warn' | 'error'

export interface LogsQuery {
  level?: LogLevel
  format?: 'structured'
}

/** /logs without `format`. */
export interface PlainLogMessage {
  type: PlainLogType
  payload: string
}

export interface LogField {
  key: string
  value: string
}

/** /logs?format=structured */
export interface StructuredLogMessage {
  /** "HH:MM:SS", router local time, no date. */
  time: string
  level: StructuredLogLevel
  message: string
  /** Always empty at the target version. */
  fields: LogField[]
}

export type LogMessage = PlainLogMessage | StructuredLogMessage

// --- Connections -------------------------------------------------------------

export type NetworkType = OpenString<'tcp' | 'udp' | 'all' | 'invalid'>

export type InboundType = OpenString<
  | 'HTTP'
  | 'HTTPS'
  | 'Socks4'
  | 'Socks5'
  | 'ShadowSocks'
  | 'Snell'
  | 'Vmess'
  | 'Vless'
  | 'Redir'
  | 'TProxy'
  | 'Trojan'
  | 'Tunnel'
  | 'Tun'
  | 'Tuic'
  | 'Hysteria2'
  | 'AnyTLS'
  | 'Mieru'
  | 'Sudoku'
  | 'TrustTunnel'
  | 'Naive'
  | 'ShadowQuic'
  | 'Inner'
  | 'Unknown'
>

export type DnsMode = OpenString<'normal' | 'fake-ip' | 'redir-host' | 'hosts' | 'unknown'>

export interface ConnectionMetadata {
  network: NetworkType
  type: InboundType
  /** "" when unknown. */
  sourceIP: string
  /** "" when unknown, common for domain targets. */
  destinationIP: string
  /** null unless a rule needed the lookup. */
  sourceGeoIP: string[] | null
  destinationGeoIP: string[] | null
  sourceIPASN: string
  destinationIPASN: string
  /** Ports are strings. */
  sourcePort: string
  destinationPort: string
  inboundIP: string
  inboundPort: string
  inboundName: string
  inboundUser: string
  /** Since v1.19.28. */
  rematchName?: string
  /** "" when only the IP is known. */
  host: string
  dnsMode: DnsMode
  uid: number
  process: string
  processPath: string
  specialProxy: string
  specialRules: string
  remoteDestination: string
  dscp: number
  /** Domain found by the sniffer, or "". */
  sniffHost: string
}

export interface Connection {
  id: string
  metadata: ConnectionMetadata
  /** Bytes since the connection opened. */
  upload: number
  download: number
  start: Timestamp
  /** Node first, outermost group last. */
  chains: string[]
  /** Same order as `chains`; "" for entries not from a provider. Since v1.19.18. */
  providerChains?: string[]
  /** "" when no rule was used (global or direct mode). */
  rule: OpenString<RuleType | ''>
  rulePayload: string
}

/** GET /connections and every message of WS /connections. */
export interface ConnectionsSnapshot {
  downloadTotal: number
  uploadTotal: number
  /** null when there are none. */
  connections: Connection[] | null
  /** Last value measured by /memory; may be 0 or stale. */
  memory: number
}

export interface ConnectionsQuery {
  /** Milliseconds, positive integer. Default 1000. */
  interval?: number
}

// --- Proxies and groups ------------------------------------------------------

export type GroupType = 'Selector' | 'URLTest' | 'Fallback' | 'LoadBalance'

export type BuiltinProxyType =
  | 'Direct'
  | 'Reject'
  | 'RejectDrop'
  | 'Compatible'
  | 'Pass'
  | 'PassRule'
  | 'Rematch'
  | 'Dns'

export type NodeType =
  | 'Shadowsocks'
  | 'ShadowsocksR'
  | 'Snell'
  | 'Socks5'
  | 'Http'
  | 'Vmess'
  | 'Vless'
  | 'Trojan'
  | 'Hysteria'
  | 'Hysteria2'
  | 'WireGuard'
  | 'Tuic'
  | 'Ssh'
  | 'Mieru'
  | 'AnyTLS'
  | 'Sudoku'
  | 'Masque'
  | 'TrustTunnel'
  | 'Naive'
  | 'ShadowQuic'
  | 'OpenVPN'
  | 'Tailscale'
  | 'ZeroTier'
  | 'EasyTier'
  | 'GostRelay'

export type ProxyType = GroupType | BuiltinProxyType | NodeType

export interface DelayHistory {
  time: Timestamp
  /** Milliseconds; 0 means the test failed. */
  delay: number
}

export interface ExtraDelay {
  alive: boolean
  history: DelayHistory[] | null
}

export interface ProxyBase {
  name: string
  alive: boolean
  /** Oldest first, at most 10. */
  history: DelayHistory[]
  /** Keyed by test URL. */
  extra: Record<string, ExtraDelay>
  udp: boolean
  uot: boolean
  xudp: boolean
  tfo: boolean
  mptcp: boolean
  smux: boolean
  interface: string
  'routing-mark': number
  /** Since v1.19.18. */
  'provider-name'?: string
  'dialer-proxy': string
}

/** Any proxy that is not a group: a node or a built-in. */
export interface ProxyNode extends ProxyBase {
  /** Unknown strings from newer cores are possible at runtime. */
  type: BuiltinProxyType | NodeType
  id: string
}

export interface ProxyGroupBase extends ProxyBase {
  type: GroupType
  /** Member names in order. An empty group lists only `emptyFallback`. */
  all: string[]
  /** A Selector reports "" when the core default URL is used. */
  testUrl: string
  hidden: boolean
  icon: string
  /** Since v1.19.28. */
  emptyFallback?: string
}

export interface SelectorGroup extends ProxyGroupBase {
  type: 'Selector'
  now: string
}

export interface UrlTestGroup extends ProxyGroupBase {
  type: 'URLTest'
  now: string
  /** "*" or ranges such as "200/204". */
  expectedStatus: string
  /** Pinned member, "" when automatic. */
  fixed: string
}

export interface FallbackGroup extends ProxyGroupBase {
  type: 'Fallback'
  now: string
  expectedStatus: string
  fixed: string
}

/** The core does not report the current member or the strategy. */
export interface LoadBalanceGroup extends ProxyGroupBase {
  type: 'LoadBalance'
  expectedStatus: string
}

export type ProxyGroup = SelectorGroup | UrlTestGroup | FallbackGroup | LoadBalanceGroup

/** Narrow with `'all' in proxy` or on `type`. */
export type Proxy = ProxyNode | ProxyGroup

/** GET /proxies. Does not include provider nodes. */
export interface ProxiesResponse {
  proxies: Record<string, Proxy>
}

/** GET /group. Random order. */
export interface GroupsResponse {
  proxies: ProxyGroup[] | null
}

/** PUT /proxies/{name} */
export interface SelectProxyBody {
  name: string
}

/** GET /proxies/{name}/delay and the provider node healthcheck. */
export interface DelayQuery {
  url: string
  /** Milliseconds, 1 to 32767. Required. */
  timeout: number
  /** Status ranges such as "200/204/401-429". */
  expected?: string
}

export interface DelayResponse {
  delay: number
}

/** GET /group/{name}/delay */
export interface GroupDelayQuery extends DelayQuery {
  /** Without `true` the pin of URLTest and Fallback is cleared. Since v1.19.36. */
  'keep-fixed'?: boolean
}

/** Only successful members are present. */
export type GroupDelayResponse = Record<string, number>

// --- Providers ---------------------------------------------------------------

export type VehicleType = OpenString<'HTTP' | 'File' | 'Inline' | 'Compatible'>

/** Bytes and unix seconds. Keys are capitalised in the API. */
export interface SubscriptionInfo {
  Upload: number
  Download: number
  Total: number
  Expire: number
}

export interface ProxyProvider {
  name: string
  type: 'Proxy'
  /** "Compatible" providers are synthetic: hide them. */
  vehicleType: VehicleType
  proxies: Proxy[]
  testUrl: string
  expectedStatus: string
  updatedAt?: Timestamp
  subscriptionInfo?: SubscriptionInfo
}

/** GET /providers/proxies */
export interface ProxyProvidersResponse {
  providers: Record<string, ProxyProvider>
}

export type RuleBehavior = OpenString<'Domain' | 'IPCIDR' | 'Classical'>
export type RuleFormat = OpenString<'YamlRule' | 'TextRule' | 'MrsRule' | ''>

export interface RuleProvider {
  name: string
  type: 'Rule'
  behavior: RuleBehavior
  format: RuleFormat
  ruleCount: number
  vehicleType: VehicleType
  updatedAt: Timestamp
  /** Inline providers only. */
  payload?: string[]
}

/** GET /providers/rules */
export interface RuleProvidersResponse {
  providers: Record<string, RuleProvider>
}

// --- Rules -------------------------------------------------------------------

export type RuleType =
  | 'Domain'
  | 'DomainSuffix'
  | 'DomainKeyword'
  | 'DomainRegex'
  | 'DomainWildcard'
  | 'GeoSite'
  | 'GeoIP'
  | 'SrcGeoIP'
  | 'IPASN'
  | 'SrcIPASN'
  | 'IPCIDR'
  | 'SrcIPCIDR'
  | 'IPSuffix'
  | 'SrcIPSuffix'
  | 'SrcPort'
  | 'DstPort'
  | 'InPort'
  | 'InUser'
  | 'InName'
  | 'InType'
  | 'ProcessName'
  | 'ProcessPath'
  | 'ProcessNameRegex'
  | 'ProcessPathRegex'
  | 'ProcessNameWildcard'
  | 'ProcessPathWildcard'
  | 'RematchName'
  | 'Match'
  | 'RuleSet'
  | 'Network'
  | 'DSCP'
  | 'Uid'
  | 'SubRules'
  | 'AND'
  | 'OR'
  | 'NOT'
  | 'Unknown'

export interface RuleExtra {
  disabled: boolean
  hitCount: number
  /** 1970 epoch when never hit. */
  hitAt: Timestamp
  /** Evaluations that did not match. */
  missCount: number
  missAt: Timestamp
}

export interface Rule {
  /** Since v1.19.19; fall back to the array position. */
  index?: number
  type: OpenString<RuleType>
  payload: string
  /** Target proxy or group; a sub-rule name for `SubRules`. */
  proxy: string
  /** Entry count for GeoIP and GeoSite, otherwise -1. */
  size: number
  /** Since v1.19.19. */
  extra?: RuleExtra
}

/** GET /rules, in evaluation order. */
export interface RulesResponse {
  rules: Rule[]
}

/** PATCH /rules/disable: rule index to disabled flag. Not persistent. */
export type DisableRulesBody = Record<number, boolean>

// --- Configs -----------------------------------------------------------------

export type Mode = 'rule' | 'global' | 'direct'
export type FindProcessMode = 'strict' | 'always' | 'off'
export type TunStack = 'gVisor' | 'System' | 'Mixed' | 'Mips'

export interface TunConfig {
  enable: boolean
  device: string
  stack: OpenString<TunStack>
  'dns-mode'?: string
  'dns-hijack': string[] | null
  'auto-route': boolean
  'auto-detect-interface': boolean
  mtu?: number
  gso?: boolean
  'gso-max-size'?: number
  'inet4-address'?: string[]
  'inet6-address'?: string[]
  'iproute2-table-index'?: number
  'iproute2-rule-index'?: number
  'auto-redirect'?: boolean
  'auto-redirect-input-mark'?: number
  'auto-redirect-output-mark'?: number
  'auto-redirect-iproute2-fallback-rule-index'?: number
  'loopback-address'?: string[]
  'strict-route'?: boolean
  'route-address'?: string[]
  'route-address-set'?: string[]
  'route-exclude-address'?: string[]
  'route-exclude-address-set'?: string[]
  'include-interface'?: string[]
  'exclude-interface'?: string[]
  'include-uid'?: number[]
  'include-uid-range'?: string[]
  'exclude-uid'?: number[]
  'exclude-uid-range'?: string[]
  'exclude-src-port'?: number[]
  'exclude-src-port-range'?: string[]
  'exclude-dst-port'?: number[]
  'exclude-dst-port-range'?: string[]
  'include-android-user'?: number[]
  'include-package'?: string[]
  'exclude-package'?: string[]
  'include-mac-address'?: string[]
  'exclude-mac-address'?: string[]
  'endpoint-independent-nat'?: boolean
  'udp-timeout'?: number
  /** Since v1.19.28. */
  'icmp-timeout'?: number
  'disable-icmp-forwarding'?: boolean
  'congestion-controller'?: string
  'file-descriptor': number
  'inet4-route-address'?: string[]
  'inet6-route-address'?: string[]
  'inet4-route-exclude-address'?: string[]
  'inet6-route-exclude-address'?: string[]
  recvmsgx?: boolean
  sendmsgx?: boolean
  'processors-per-channel'?: number
}

/** Fields of `tun` that GET returns but PATCH ignores. */
export type TunReadonlyField =
  | 'inet4-address'
  | 'exclude-src-port'
  | 'exclude-src-port-range'
  | 'exclude-dst-port'
  | 'exclude-dst-port-range'
  | 'disable-icmp-forwarding'

/** `enable` is mandatory: omitting it turns TUN off. */
export type TunPatch = Pick<TunConfig, 'enable'> &
  Partial<Omit<TunConfig, 'enable' | TunReadonlyField>>

/** Contains secrets (token, users, private-key): redact before showing. */
export interface TuicServerConfig {
  enable: boolean
  listen: string
  token?: string[]
  users?: Record<string, string>
  certificate: string
  'private-key': string
  'client-auth-type'?: string
  'client-auth-cert'?: string
  'ech-key'?: string
  'congestion-controller'?: string
  'max-idle-time'?: number
  'authentication-timeout'?: number
  alpn?: string[]
  'max-udp-relay-packet-size'?: number
  'max-datagram-frame-size'?: number
  cwnd?: number
  'bbr-profile'?: string
  'mux-option'?: {
    padding?: boolean
    brutal?: { enabled: boolean; up?: string; down?: string }
  }
}

export type TuicServerPatch = Pick<TuicServerConfig, 'enable'> &
  Partial<Omit<TuicServerConfig, 'enable'>>

export interface GeoxUrl {
  'geo-ip': string
  mmdb: string
  asn: string
  'geo-site': string
}

/** GET /configs: runtime values, not the config file. */
export interface Configs {
  port: number
  'socks-port': number
  'redir-port': number
  'tproxy-port': number
  'mixed-port': number
  tun: TunConfig
  'tuic-server': TuicServerConfig
  /** May contain credentials. */
  'ss-config': string
  /** May contain credentials. */
  'vmess-config': string
  /** User names only. */
  authentication: string[] | null
  'skip-auth-prefixes': string[] | null
  'lan-allowed-ips': string[] | null
  'lan-disallowed-ips': string[] | null
  'allow-lan': boolean
  'bind-address': string
  'inbound-tfo': boolean
  'inbound-mptcp': boolean
  mode: Mode
  'unified-delay': boolean
  'log-level': LogLevel
  ipv6: boolean
  'interface-name': string
  'routing-mark': number
  'geox-url': GeoxUrl
  'geo-auto-update': boolean
  'geo-update-interval': number
  'geodata-mode': boolean
  'geodata-loader': string
  'geosite-matcher': string
  'tcp-concurrent': boolean
  'find-process-mode': FindProcessMode
  sniffing: boolean
  'global-ua': string
  'etag-support': boolean
  'keep-alive-idle': number
  'keep-alive-interval': number
  'disable-keep-alive': boolean
}

/** Keys PATCH /configs applies as plain values. */
export type PatchableConfigKey =
  | 'port'
  | 'socks-port'
  | 'redir-port'
  | 'tproxy-port'
  | 'mixed-port'
  | 'ss-config'
  | 'vmess-config'
  | 'allow-lan'
  | 'bind-address'
  | 'mode'
  | 'log-level'
  | 'ipv6'
  | 'sniffing'
  | 'tcp-concurrent'
  | 'find-process-mode'
  | 'interface-name'

/** PATCH /configs. Memory only: every change is lost on restart. */
export interface ConfigsPatch extends Partial<Pick<Configs, PatchableConfigKey>> {
  tun?: TunPatch
  'tuic-server'?: TuicServerPatch
  'skip-auth-prefixes'?: string[]
  'lan-allowed-ips'?: string[]
  'lan-disallowed-ips'?: string[]
}

export interface ReloadConfigsQuery {
  /** true also applies ports, allow-lan, bind-address and LAN IP lists. */
  force?: boolean
}

/** PUT /configs. `payload` wins over `path`; {} reloads the current file. */
export interface ReloadConfigsBody {
  /** Absolute path in the home directory or SAFE_PATHS. */
  path?: string
  /** YAML text. Applied but never saved. */
  payload?: string
}

// --- DNS ---------------------------------------------------------------------

export interface DnsQuery {
  name: string
  /** Upper-case record type. Default "A". */
  type?: OpenString<
    'A' | 'AAAA' | 'CNAME' | 'MX' | 'TXT' | 'NS' | 'SRV' | 'PTR' | 'HTTPS' | 'SOA' | 'CAA'
  >
}

export interface DnsQuestion {
  Name: string
  Qtype: number
  Qclass: number
}

export interface DnsRecord {
  name: string
  type: number
  TTL: number
  data: string
}

/** GET /dns/query. NXDOMAIN is HTTP 200 with Status 3. */
export interface DnsQueryResponse {
  Status: number
  Question: DnsQuestion[]
  TC: boolean
  RD: boolean
  RA: boolean
  AD: boolean
  CD: boolean
  Answer?: DnsRecord[]
  Authority?: DnsRecord[]
  Additional?: DnsRecord[]
}

// --- Storage -----------------------------------------------------------------

export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue }

/** GET /storage/{key}: null when the key is missing. Since v1.19.24. */
export type StorageResponse<T = JsonValue> = T | null
