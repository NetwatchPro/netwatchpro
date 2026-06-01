// frontend/src/components/ui.jsx
// Shared low-level UI primitives

import { useState, useEffect, useRef } from 'react'
import { LineChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis, AreaChart, Area } from 'recharts'

// ── Severity helpers ──────────────────────────────────────────────────────────
export const SEV_COLORS = {
  critical: '#ef4444', warning: '#f59e0b', info: '#3b82f6',
  ok: '#22c55e', unknown: '#64748b', debug: '#64748b',
}
export const SEV_CLASS = {
  critical: 'badge-err', warning: 'badge-warn', info: 'badge-info',
  ok: 'badge-ok', unknown: 'badge-off',
}
export const SYSLOG_SEV = {
  0: 'EMERG', 1: 'ALERT', 2: 'CRIT', 3: 'ERR',
  4: 'WARN', 5: 'NOTICE', 6: 'INFO', 7: 'DEBUG',
}
export const SYSLOG_SEV_CLASS = {
  0: 'badge-err', 1: 'badge-err', 2: 'badge-err', 3: 'badge-err',
  4: 'badge-warn', 5: 'badge-info', 6: 'badge-info', 7: 'badge-off',
}

// ── Badge ─────────────────────────────────────────────────────────────────────
export function Badge({ label, cls = 'badge-info', style }) {
  return <span className={`badge ${cls}`} style={style}>{label}</span>
}

// ── Status dot ────────────────────────────────────────────────────────────────
export function StatusDot({ status }) {
  const color = { up: '#22c55e', down: '#ef4444', degraded: '#f59e0b',
                  unknown: '#64748b', fault: '#ef4444' }[status] || '#64748b'
  return <span style={{
    display: 'inline-block', width: 7, height: 7,
    borderRadius: '50%', background: color, flexShrink: 0,
    boxShadow: status === 'up' ? `0 0 5px ${color}55` : 'none'
  }} />
}

// ── Gauge bar ─────────────────────────────────────────────────────────────────
export function GaugeBar({ value, warn = 70, crit = 90, unit = '%', label, height = 6 }) {
  const color = value >= crit ? '#ef4444' : value >= warn ? '#f59e0b' : '#22c55e'
  return (
    <div style={{ marginBottom: 10 }}>
      {label && (
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10,
                      color: 'var(--t2)', marginBottom: 3 }}>
          <span>{label}</span>
          <span style={{ color, fontWeight: 600 }}>{value.toFixed(1)}{unit}</span>
        </div>
      )}
      <div style={{ height, background: 'var(--bg4)', borderRadius: 3, overflow: 'hidden' }}>
        <div style={{ width: `${Math.min(value, 100)}%`, height: '100%',
                      background: color, borderRadius: 3,
                      transition: 'width 0.4s ease, background 0.3s' }} />
      </div>
    </div>
  )
}

// ── Stat card ─────────────────────────────────────────────────────────────────
export function StatCard({ label, value, sub, valueColor = 'var(--accent2)', icon }) {
  return (
    <div className="stat-card">
      <div className="stat-label">{icon && <span style={{ marginRight: 5 }}>{icon}</span>}{label}</div>
      <div className="stat-value" style={{ color: valueColor }}>{value}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  )
}

// ── Panel card ────────────────────────────────────────────────────────────────
export function PanelCard({ title, badge, children, style, headerRight }) {
  return (
    <div className="panel-card" style={style}>
      <div className="card-head">
        <span>{title}</span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {headerRight}
          {badge}
        </div>
      </div>
      <div className="card-body">{children}</div>
    </div>
  )
}

// ── Data table ────────────────────────────────────────────────────────────────
export function DataTable({ columns, rows, onRowClick, emptyMsg = 'No data' }) {
  if (!rows?.length) return (
    <div style={{ padding: '24px 16px', textAlign: 'center', color: 'var(--t3)', fontSize: 11 }}>
      {emptyMsg}
    </div>
  )
  return (
    <table className="data-table">
      <thead>
        <tr>{columns.map(c => <th key={c.key || c.label}>{c.label}</th>)}</tr>
      </thead>
      <tbody>
        {rows.map((row, i) => (
          <tr key={i} onClick={() => onRowClick?.(row)}
              style={{ cursor: onRowClick ? 'pointer' : undefined }}>
            {columns.map(c => (
              <td key={c.key || c.label} style={c.style}>
                {c.render ? c.render(row[c.key], row) : row[c.key]}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

// ── Sparkline ─────────────────────────────────────────────────────────────────
export function Sparkline({ data, dataKey = 'value', color = '#3b82f6', height = 40 }) {
  if (!data?.length) return <div style={{ height, background: 'var(--bg4)', borderRadius: 3 }} />
  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={data} margin={{ top: 2, right: 0, bottom: 2, left: 0 }}>
        <defs>
          <linearGradient id={`sg-${color.replace('#','')}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity={0.3} />
            <stop offset="100%" stopColor={color} stopOpacity={0.02} />
          </linearGradient>
        </defs>
        <Area type="monotone" dataKey={dataKey} stroke={color} strokeWidth={1.5}
              fill={`url(#sg-${color.replace('#','')})`} dot={false} />
        <Tooltip
          contentStyle={{ background: 'var(--bg2)', border: '1px solid var(--border2)',
                          fontSize: 10, padding: '3px 8px', borderRadius: 4 }}
          labelFormatter={() => ''}
          formatter={v => [typeof v === 'number' ? v.toFixed(2) : v, dataKey]}
        />
      </AreaChart>
    </ResponsiveContainer>
  )
}

// ── Mini traffic chart ────────────────────────────────────────────────────────
export function TrafficChart({ data, height = 120 }) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: 0 }}>
        <defs>
          <linearGradient id="gin" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#3b82f6" stopOpacity={0.35} />
            <stop offset="100%" stopColor="#3b82f6" stopOpacity={0.02} />
          </linearGradient>
          <linearGradient id="gout" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#22c55e" stopOpacity={0.25} />
            <stop offset="100%" stopColor="#22c55e" stopOpacity={0.02} />
          </linearGradient>
        </defs>
        <XAxis dataKey="ts" hide />
        <YAxis hide />
        <Tooltip
          contentStyle={{ background: 'var(--bg2)', border: '1px solid var(--border2)',
                          fontSize: 10, padding: '4px 8px', borderRadius: 4 }}
          formatter={v => [`${Number(v).toFixed(2)} Mbps`]}
          labelFormatter={() => ''}
        />
        <Area type="monotone" dataKey="in_mbps"  stroke="#3b82f6" strokeWidth={1.5}
              fill="url(#gin)"  dot={false} name="IN" />
        <Area type="monotone" dataKey="out_mbps" stroke="#22c55e" strokeWidth={1.5}
              fill="url(#gout)" dot={false} name="OUT" />
      </AreaChart>
    </ResponsiveContainer>
  )
}

// ── Loading spinner ───────────────────────────────────────────────────────────
export function Spinner({ size = 20 }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center',
                  padding: 20 }}>
      <div style={{
        width: size, height: size, border: '2px solid var(--bg4)',
        borderTop: '2px solid var(--accent)', borderRadius: '50%',
        animation: 'spin 0.8s linear infinite'
      }} />
    </div>
  )
}

// ── Empty state ───────────────────────────────────────────────────────────────
export function Empty({ msg = 'No data available' }) {
  return (
    <div style={{ padding: '32px 16px', textAlign: 'center', color: 'var(--t3)', fontSize: 11 }}>
      {msg}
    </div>
  )
}

// ── Clock ─────────────────────────────────────────────────────────────────────
export function Clock() {
  const [time, setTime] = useState('')
  useEffect(() => {
    const tick = () => setTime(new Date().toLocaleTimeString('en-US', { hour12: false }))
    tick()
    const id = setInterval(tick, 1000)
    return () => clearInterval(id)
  }, [])
  return <span style={{ fontFamily: 'var(--font)', fontSize: 11, color: 'var(--t3)' }}>{time}</span>
}

// ── Live alert toast strip ────────────────────────────────────────────────────
export function AlertToast({ alert, onDismiss }) {
  const color = SEV_COLORS[alert.severity] || '#64748b'
  useEffect(() => {
    const id = setTimeout(() => onDismiss(alert.id), 8000)
    return () => clearTimeout(id)
  }, [alert.id])
  return (
    <div style={{
      padding: '8px 14px', marginBottom: 6, borderRadius: 6,
      background: 'var(--bg2)', border: `1px solid ${color}55`,
      borderLeft: `3px solid ${color}`,
      display: 'flex', alignItems: 'center', gap: 10,
      animation: 'slideIn 0.2s ease',
      fontSize: 11, cursor: 'pointer',
    }} onClick={() => onDismiss(alert.id)}>
      <span style={{ color, fontWeight: 700, fontSize: 9, letterSpacing: '0.1em' }}>
        {alert.severity?.toUpperCase()}
      </span>
      <span style={{ color: 'var(--t)', flex: 1 }}>{alert.title}</span>
      <span style={{ color: 'var(--t3)', fontSize: 9 }}>{alert.source}</span>
      <span style={{ color: 'var(--t3)', marginLeft: 4 }}>✕</span>
    </div>
  )
}

// ── Uptime formatter ──────────────────────────────────────────────────────────
export function formatUptime(secs) {
  if (!secs) return '—'
  const d = Math.floor(secs / 86400)
  const h = Math.floor((secs % 86400) / 3600)
  const m = Math.floor((secs % 3600) / 60)
  if (d > 0) return `${d}d ${h}h`
  if (h > 0) return `${h}h ${m}m`
  return `${m}m`
}

export function fmtBytes(b) {
  if (!b) return '0 B'
  if (b > 1e12) return (b / 1e12).toFixed(2) + ' TB'
  if (b > 1e9)  return (b / 1e9).toFixed(2)  + ' GB'
  if (b > 1e6)  return (b / 1e6).toFixed(2)  + ' MB'
  if (b > 1e3)  return (b / 1e3).toFixed(1)  + ' KB'
  return b + ' B'
}
