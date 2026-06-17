// frontend/src/lib/api.js
// REST client + WebSocket manager for NetWatch Pro

const BASE = import.meta.env.VITE_API_URL || ''

async function request(path, opts = {}) {
  const token = localStorage.getItem('nw_token')
  const res = await fetch(`${BASE}${path}`, {
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...opts.headers
    },
    ...opts
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`${res.status} ${res.statusText}: ${text}`)
  }
  return res.json()
}

export const api = {
  // Summary
  summary:           ()      => request('/api/summary'),
  health:            ()      => request('/api/health'),

  // Devices
  devices:           ()      => request('/api/devices'),
  device:            id      => request(`/api/devices/${id}`),
  createDevice:      body    => request('/api/devices', { method: 'POST', body: JSON.stringify(body) }),
  deleteDevice:      id      => request(`/api/devices/${id}`, { method: 'DELETE' }),

  // Interfaces
  interfaces:        id      => request(`/api/devices/${id}/interfaces`),
  trafficHistory:    (id, h) => request(`/api/interfaces/${id}/traffic?hours=${h||1}`),

  // Metrics
  deviceMetrics:     (id, m, h) => request(`/api/devices/${id}/metrics?metric=${m}&hours=${h||24}`),

  // LLDP
  lldp:              ()      => request('/api/lldp'),
  rogues:            ()      => request('/api/lldp/rogues'),

  // Syslog
  syslog:            params  => {
    const q = new URLSearchParams(params).toString()
    return request(`/api/syslog?${q}`)
  },
  syslogStats:       h       => request(`/api/syslog/stats?hours=${h||24}`),

  // sFlow
  topTalkers:        n       => request(`/api/sflow/top-talkers?n=${n||20}`),
  topFlows:          n       => request(`/api/sflow/top-flows?n=${n||20}`),
  protoDist:         ()      => request('/api/sflow/protocol-distribution'),
  throughput:        ()      => request('/api/sflow/throughput'),

  // WMI
  wmiLatest:         id      => request(`/api/devices/${id}/wmi/latest`),
  wmiHistory:        (id, h) => request(`/api/devices/${id}/wmi/history?hours=${h||24}`),

  // Alerts
  alerts:            params  => {
    const q = new URLSearchParams(params).toString()
    return request(`/api/alerts?${q}`)
  },
  acknowledgeAlert:  (id, by) => request(`/api/alerts/${id}/acknowledge`, {
    method: 'POST', body: JSON.stringify({ ack_by: by })
  }),
  resolveAlert:      id      => request(`/api/alerts/${id}/resolve`, { method: 'POST' }),
  alertRules:        ()      => request('/api/alert-rules'),
  updateRule:        (id, d) => request(`/api/alert-rules/${id}`, {
    method: 'PATCH', body: JSON.stringify(d)
  }),
}

// ── WebSocket manager ─────────────────────────────────────────────────────────

const _wsProto = location.protocol === 'https:' ? 'wss' : 'ws'
const WS_URL = import.meta.env.VITE_WS_URL || `${_wsProto}://${location.host}/ws`

class WSManager {
  constructor() {
    this._listeners = new Set()
    this._ws = null
    this._reconnectDelay = 2000
    this._alive = false
  }

  connect() {
    if (this._ws?.readyState === WebSocket.OPEN) return
    try {
      const _tok = localStorage.getItem('nw_token') || ''
      this._ws = new WebSocket(WS_URL + '?token=' + encodeURIComponent(_tok))
      this._ws.onopen    = () => { this._alive = true; this._reconnectDelay = 2000 }
      this._ws.onmessage = e => {
        try {
          const msg = JSON.parse(e.data)
          this._listeners.forEach(fn => fn(msg))
        } catch {}
      }
      this._ws.onclose = () => {
        this._alive = false
        setTimeout(() => this.connect(), this._reconnectDelay)
        this._reconnectDelay = Math.min(this._reconnectDelay * 1.5, 30000)
      }
      this._ws.onerror = () => this._ws?.close()
    } catch {
      setTimeout(() => this.connect(), this._reconnectDelay)
    }
  }

  subscribe(fn) {
    this._listeners.add(fn)
    return () => this._listeners.delete(fn)
  }

  get connected() { return this._alive }
}

export const ws = new WSManager()
