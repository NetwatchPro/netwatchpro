// frontend/src/lib/store.js
import { create } from 'zustand'
import { api, ws } from './api.js'

export const useStore = create((set, get) => ({
  // ── Connection ─────────────────────────────────────────────────────────────
  wsConnected: false,
  lastUpdate: null,

  // ── Summary ────────────────────────────────────────────────────────────────
  summary: null,

  // ── Devices ────────────────────────────────────────────────────────────────
  devices: [],
  devicesLoading: false,

  // ── Interfaces ─────────────────────────────────────────────────────────────
  interfaces: {},       // { deviceId: [...] }
  ifaceLoading: {},

  // ── LLDP ───────────────────────────────────────────────────────────────────
  lldpNeighbors: [],
  lldpLoading: false,

  // ── Syslog ─────────────────────────────────────────────────────────────────
  syslogEntries: [],
  syslogLoading: false,
  syslogFilter: { severity: '', source_ip: '', search: '', hours: '1' },

  // ── sFlow ──────────────────────────────────────────────────────────────────
  topTalkers: [],
  topFlows: [],
  protoDist: {},
  throughput: { in_mbps: 0, out_mbps: 0 },
  throughputHistory: [],   // rolling 60-sample array for sparkline

  // ── WMI ────────────────────────────────────────────────────────────────────
  wmiData: {},            // { deviceId: snapshot }
  wmiLoading: {},

  // ── Alerts ─────────────────────────────────────────────────────────────────
  alerts: [],
  alertsLoading: false,
  alertRules: [],
  liveAlerts: [],          // real-time alerts from WS (last 20)

  // ══════════════════════════════════════════════════════════════════════════
  // Actions
  // ══════════════════════════════════════════════════════════════════════════

  init() {
    ws.connect()
    const unsub = ws.subscribe(msg => get().handleWSMessage(msg))
    // Initial loads
    get().fetchSummary()
    get().fetchDevices()
    get().fetchAlerts()
    // Periodic refresh every 30s for things not on WS
    setInterval(() => {
      get().fetchSummary()
      get().fetchSyslog()
    }, 30_000)
    return unsub
  },

  handleWSMessage(msg) {
    if (msg.type === 'connected') {
      set({ wsConnected: true })
    } else if (msg.type === 'ping') {
      set({ wsConnected: true })
    } else if (msg.type === 'summary') {
      const s = msg.data
      set({ summary: s, lastUpdate: new Date() })
      // Append throughput sample for sparkline
      set(state => ({
        throughputHistory: [
          ...state.throughputHistory.slice(-59),
          { ts: Date.now(), in_mbps: s.throughput_mbps || 0, out_mbps: s.throughput_out_mbps || 0 }
        ]
      }))
    } else if (msg.type === 'alert') {
      set(state => ({
        liveAlerts: [{ ...msg, id: Date.now() }, ...state.liveAlerts].slice(0, 20)
      }))
      // Refresh alert list
      get().fetchAlerts()
    }
  },

  async fetchSummary() {
    try {
      const s = await api.summary()
      set({ summary: s, lastUpdate: new Date() })
    } catch {}
  },

  async fetchDevices() {
    set({ devicesLoading: true })
    try {
      const devices = await api.devices()
      set({ devices, devicesLoading: false })
    } catch { set({ devicesLoading: false }) }
  },

  async fetchInterfaces(deviceId) {
    set(s => ({ ifaceLoading: { ...s.ifaceLoading, [deviceId]: true } }))
    try {
      const ifaces = await api.interfaces(deviceId)
      set(s => ({
        interfaces: { ...s.interfaces, [deviceId]: ifaces },
        ifaceLoading: { ...s.ifaceLoading, [deviceId]: false }
      }))
    } catch { set(s => ({ ifaceLoading: { ...s.ifaceLoading, [deviceId]: false } })) }
  },

  async fetchLLDP() {
    set({ lldpLoading: true })
    try {
      const n = await api.lldp()
      set({ lldpNeighbors: n, lldpLoading: false })
    } catch { set({ lldpLoading: false }) }
  },

  async fetchSyslog(overrides = {}) {
    set({ syslogLoading: true })
    const f = { ...get().syslogFilter, ...overrides }
    const params = {}
    if (f.severity) params.severity = f.severity
    if (f.source_ip) params.source_ip = f.source_ip
    if (f.search)   params.search = f.search
    params.hours  = f.hours || 1
    params.limit  = 500
    try {
      const entries = await api.syslog(params)
      set({ syslogEntries: entries, syslogLoading: false, syslogFilter: f })
    } catch { set({ syslogLoading: false }) }
  },

  setSyslogFilter(updates) {
    const f = { ...get().syslogFilter, ...updates }
    set({ syslogFilter: f })
    get().fetchSyslog(updates)
  },

  async fetchSFlow() {
    try {
      const [talkers, flows, proto, tput] = await Promise.all([
        api.topTalkers(20),
        api.topFlows(20),
        api.protoDist(),
        api.throughput(),
      ])
      set({ topTalkers: talkers, topFlows: flows, protoDist: proto, throughput: tput })
    } catch {}
  },

  async fetchWMI(deviceId) {
    set(s => ({ wmiLoading: { ...s.wmiLoading, [deviceId]: true } }))
    try {
      const data = await api.wmiLatest(deviceId)
      set(s => ({
        wmiData: { ...s.wmiData, [deviceId]: data },
        wmiLoading: { ...s.wmiLoading, [deviceId]: false }
      }))
    } catch { set(s => ({ wmiLoading: { ...s.wmiLoading, [deviceId]: false } })) }
  },

  async fetchAlerts() {
    set({ alertsLoading: true })
    try {
      const alerts = await api.alerts({ state: 'open', hours: 48 })
      set({ alerts, alertsLoading: false })
    } catch { set({ alertsLoading: false }) }
  },

  async acknowledgeAlert(id) {
    await api.acknowledgeAlert(id, 'ops')
    get().fetchAlerts()
  },

  async resolveAlert(id) {
    await api.resolveAlert(id)
    get().fetchAlerts()
  },

  async fetchAlertRules() {
    const rules = await api.alertRules()
    set({ alertRules: rules })
  },
}))
