function _authHdr() {
  const t = localStorage.getItem('nw_token')
  return t ? { Authorization: 'Bearer ' + t } : {}
}

// frontend/src/App.jsx — NetWatch Pro v2
// macOS dark theme redesign

import { useState, useEffect, useRef } from 'react'
import { useStore } from './lib/store'
import SwitchDetail from './pages/SwitchDetail'

// ── Constants ─────────────────────────────────────────────────────────────────

const VENDORS_BY_TYPE = {
  switch:   ['Aruba','Cisco','Juniper','HP','Dell','Netgear','Ubiquiti','Other'],
  router:   ['Aruba','Cisco','Juniper','MikroTik','Palo Alto','Fortinet','Other'],
  firewall: ['Palo Alto','Fortinet','Cisco','SonicWall','pfSense','Other'],
  ap:       ['Aruba','Cisco','Ubiquiti','Ruckus','Other'],
  other:    ['Other'],
}
const DEVICE_TYPES  = ['switch','router','firewall','ap','other']
const SWITCH_METHODS = {
  auto:     'Auto-detect',
  aoscx:    'Aruba AOS-CX REST API',
  snmp_ssh: 'SNMP + SSH',
  snmp:     'SNMP only',
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function StatusDot({ status, size = 8 }) {
  const cls = status === 'up' ? 'up' : status === 'down' ? 'down' : status === 'warning' ? 'warn' : 'unknown'
  return <span className={`status-dot ${cls}`} style={{ width: size, height: size }} />
}

function Inp({ value, onChange, placeholder, type = 'text', style = {}, autoComplete }) {
  return (
    <input type={type} value={value ?? ''} onChange={e => onChange(e.target.value)}
           placeholder={placeholder} autoComplete={autoComplete}
           style={{ background:'rgba(255,255,255,0.07)', border:'1px solid var(--border)',
                    color:'var(--t)', padding:'7px 11px', borderRadius:8,
                    fontFamily:'var(--font)', fontSize:12, width:'100%', ...style }} />
  )
}

function Sel({ value, onChange, options }) {
  return (
    <select value={value ?? ''} onChange={e => onChange(e.target.value)}
            style={{ background:'rgba(255,255,255,0.07)', border:'1px solid var(--border)',
                     color:'var(--t)', padding:'7px 11px', borderRadius:8,
                     fontFamily:'var(--font)', fontSize:12, width:'100%' }}>
      {options.map(([v,l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  )
}

function Lbl({ children, half, span2 }) {
  return (
    <div style={{ gridColumn: span2 ? 'span 2' : half ? 'span 1' : 'span 2' }}>
      <div style={{ fontSize:10, fontWeight:600, color:'var(--t3)', textTransform:'uppercase',
                    letterSpacing:'0.06em', marginBottom:5 }}>
        {children}
      </div>
    </div>
  )
}

function Field({ label, children, half, span2 }) {
  return (
    <div style={{ gridColumn: span2 ? 'span 2' : half ? 'span 1' : 'span 2' }}>
      <div style={{ fontSize:10, fontWeight:600, color:'var(--t3)', textTransform:'uppercase',
                    letterSpacing:'0.06em', marginBottom:5 }}>
        {label}
      </div>
      {children}
    </div>
  )
}

function SectionDivider({ label }) {
  return (
    <div style={{ gridColumn:'span 2', display:'flex', alignItems:'center', gap:10,
                  margin:'4px 0 0' }}>
      <div style={{ fontSize:9, fontWeight:700, color:'var(--t3)', textTransform:'uppercase',
                    letterSpacing:'0.08em', whiteSpace:'nowrap' }}>{label}</div>
      <div style={{ flex:1, height:1, background:'var(--border)' }} />
    </div>
  )
}

// ── Device Modal ──────────────────────────────────────────────────────────────

function DeviceModal({ device, onSave, onClose }) {
  const isEdit = !!device?.id
  const [form, setForm] = useState({
    hostname:        device?.hostname        || '',
    ip_address:      device?.ip_address      || '',
    device_type:     device?.device_type     || 'switch',
    vendor:          device?.vendor          || '',
    model:           device?.model           || '',
    location:        device?.location        || '',
    description:     device?.description     || '',
    snmp_community:  device?.snmp_community  === 'has_password' ? '' : (device?.snmp_community || ''),
    snmp_version:    device?.snmp_version    || '2c',
    backup_method:   device?.backup_method   || 'auto',
    backup_username: device?.backup_username === 'has_password' ? '' : (device?.backup_username || ''),
    backup_password: device?.backup_password === 'has_password' ? '' : (device?.backup_password || ''),
    ssh_port:        device?.ssh_port        || 22,
  })
  const [saving,    setSaving]    = useState(false)
  const [error,     setError]     = useState('')
  const [probing,   setProbing]   = useState(false)
  const [probeMsg,  setProbeMsg]  = useState(null)
  const [testRes,   setTestRes]   = useState(null)
  const [snmpTest,  setSnmpTest]  = useState(null)
  const [snmpTesting,setSnmpTesting]=useState(false)

  function set(k, v) { setForm(f => ({ ...f, [k]: v })) }

  const vendors = VENDORS_BY_TYPE[form.device_type] || ['Other']
  const isAruba = form.vendor === 'Aruba' || form.backup_method === 'aoscx'

  async function probe() {
    setProbing(true); setProbeMsg({text:'Probing...'})
    try {
      if (form.backup_username && form.ip_address) {
        const r = await fetch('/api/aoscx-probe', {
          method:'POST', headers:{..._authHdr(),'Content-Type':'application/json'},
          body:JSON.stringify({ip:form.ip_address,username:form.backup_username,password:form.backup_password})
        })
        const d = await r.json()
        if (d.ok) {
          const u = {}
          if (d.hostname) u.hostname = d.hostname
          if (d.platform) u.model    = d.platform
          u.vendor = 'Aruba'; u.backup_method = 'aoscx'
          setForm(f => ({...f, ...u}))
          setProbeMsg({ok:true, text:'✓ ' + (d.hostname||'') + (d.platform ? ' — ' + d.platform : '')})
          setProbing(false); return
        } else {
          setProbeMsg({ok:false, text:'✗ ' + (d.detail||d.error||'AOS-CX connection failed')})
          setProbing(false); return
        }
      }
      setProbeMsg({ok:false, text:'Enter AOS-CX credentials to auto-detect'})
    } catch(e) { setProbeMsg({ok:false, text:String(e)}) }
    setProbing(false)
  }


  async function testAoscx() {
    if (!form.backup_username) { setTestRes({ ok:false, text:'Enter username first' }); return }
    setTestRes({ text:'Testing...' })
    if (!form.backup_password && isEdit) {
      try {
        const r = await fetch(`/api/devices/${device.id}/diagnose`, {headers:_authHdr()})
        const d = await r.json()
        setTestRes(d.login_success
          ? { ok:true,  text:('✓ Connected — ' + (d.aoscx_hostname||'') + ' ' + (d.aoscx_platform||'')).trim() }
          : { ok:false, text:`✗ ${d.login_error||'Login failed'}` })
      } catch(e) { setTestRes({ ok:false, text:String(e) }) }
      return
    }
    if (!form.backup_password) { setTestRes({ ok:false, text:'Enter password first' }); return }
    try {
      const r = await fetch('/api/aoscx-probe', {
        method:'POST', headers:{..._authHdr(),'Content-Type':'application/json'},
        body: JSON.stringify({ ip:form.ip_address, username:form.backup_username, password:form.backup_password })
      })
      const d = await r.json()
      setTestRes(d.ok
        ? { ok:true,  text:('✓ Connected — ' + (d.hostname||'') + ' ' + (d.platform||'')).trim() }
        : { ok:false, text:'✗ ' + (d.detail||d.error||'Connection failed') })
    } catch(e) { setTestRes({ ok:false, text:String(e) }) }
  }

  async function testSnmp() {
    setSnmpTesting(true); setSnmpTest(null)
    try {
      const r = await fetch('/api/devices/test-snmp',{
        method:'POST',headers:{..._authHdr(),'Content-Type':'application/json'},
        body:JSON.stringify({ip:form.ip_address,version:form.snmp_version||'2c',community:form.snmp_community||'public'})
      })
      const d = await r.json()
      setSnmpTest(d.ok?{ok:true,text:'✓ '+(d.sys_name||'SNMP OK')}:{ok:false,text:'✗ '+(d.detail||d.error||'No response')})
    } catch(e){setSnmpTest({ok:false,text:String(e)})}
    setSnmpTesting(false)
  }

  async function save() {
    if (!form.hostname || !form.ip_address) { setError('Hostname and IP required'); return }
    setSaving(true); setError('')
    try {
      const payload = { ...form }
      if (isEdit) {
        if (!payload.backup_password) delete payload.backup_password
        if (!payload.backup_username) delete payload.backup_username
        if (!payload.snmp_community)  delete payload.snmp_community
      }
      const r = await fetch(isEdit ? `/api/devices/${device.id}` : '/api/devices', {
        method: isEdit ? 'PATCH' : 'POST',
        headers: { ..._authHdr(), 'Content-Type':'application/json' },
        body: JSON.stringify(payload),
      })
      if (!r.ok) throw new Error(await r.text())
      onSave()
    } catch(e) { setError(String(e)) }
    setSaving(false)
  }


  const inp = { background:'rgba(255,255,255,0.07)', border:'1px solid var(--border)',
                color:'var(--t)', padding:'7px 11px', borderRadius:8,
                fontFamily:'var(--font)', fontSize:12, width:'100%' }

  return (
    <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.7)',
                  display:'flex', alignItems:'center', justifyContent:'center',
                  zIndex:200, backdropFilter:'blur(8px)' }}
         onClick={e => e.target === e.currentTarget && onClose()}>
      <div style={{ background:'rgba(20,20,30,0.95)', border:'1px solid rgba(255,255,255,0.12)',
                    borderRadius:16, width:580, maxHeight:'90vh',
                    display:'flex', flexDirection:'column',
                    boxShadow:'0 24px 64px rgba(0,0,0,0.8)' }}>

        <div style={{ padding:24, overflowY:'auto', flex:1 }}>
        <div style={{ fontSize:15, fontWeight:700, marginBottom:20, color:'var(--t)' }}>
          {isEdit ? 'Edit — ' + device.hostname : 'Add Device'}
        </div>

        <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:14 }}>
          <Field label="Hostname" half>
            <input value={form.hostname} onChange={e=>set('hostname',e.target.value)}
                   placeholder="switch-01" style={inp} />
          </Field>
          <Field label="IP Address" half>
            <input value={form.ip_address} onChange={e=>set('ip_address',e.target.value)}
                   placeholder="192.168.1.1" style={inp} />
          </Field>
          <Field label="Device Type" half>
            <select value={form.device_type}
                    onChange={e=>{ set('device_type',e.target.value); set('vendor',(VENDORS_BY_TYPE[e.target.value]||['Other'])[0]) }}
                    style={inp}>
              {DEVICE_TYPES.map(t=><option key={t} value={t}>{t.charAt(0).toUpperCase()+t.slice(1)}</option>)}
            </select>
          </Field>
          <Field label="Vendor" half>
            <select value={form.vendor}
                    onChange={e=>{ set('vendor',e.target.value); if(e.target.value==='Aruba') set('backup_method','aoscx') }}
                    style={inp}>
              {vendors.map(v=><option key={v} value={v}>{v}</option>)}
            </select>
          </Field>
          <Field label="Model" half>
            <input value={form.model} onChange={e=>set('model',e.target.value)} placeholder="6200" style={inp} />
          </Field>
          <Field label="Location" half>
            <input value={form.location} onChange={e=>set('location',e.target.value)} placeholder="IDF-1" style={inp} />
          </Field>

          <SectionDivider label="SNMP" />
          <Field label="Community String" half>
            <input value={form.snmp_community} onChange={e=>set('snmp_community',e.target.value)}
                   placeholder={isEdit && device?.snmp_community==='has_password' ? 'saved — type to change' : 'public'}
                   style={inp} />
          </Field>
          <Field label="Version" half>
            <select value={form.snmp_version} onChange={e=>set('snmp_version',e.target.value)} style={inp}>
              <option value="2c">v2c</option>
              <option value="1">v1</option>
              <option value="3">v3</option>
            </select>
          </Field>

          <SectionDivider label="Switch Login" />
          <Field label="Connection Method" span2>
            <select value={form.backup_method} onChange={e=>set('backup_method',e.target.value)} style={inp}>
              {Object.entries(SWITCH_METHODS).map(([v,l])=><option key={v} value={v}>{l}</option>)}
            </select>
          </Field>

          {isAruba && (
            <div style={{ gridColumn:'span 2', padding:'8px 12px', borderRadius:8,
                          background:'rgba(59,130,246,0.08)', border:'1px solid rgba(59,130,246,0.2)',
                          fontSize:10, color:'#60a5fa' }}>
              ✓ AOS-CX REST API — full metrics available
            </div>
          )}

          <Field label={isAruba ? 'AOS-CX Username' : 'SSH Username'} half>
            <input value={form.backup_username} onChange={e=>set('backup_username',e.target.value)}
                   placeholder="admin" autoComplete="off" style={inp} />
          </Field>
          <Field label="Password" half>
            <input type="password" value={form.backup_password}
                   onChange={e=>set('backup_password',e.target.value)}
                   placeholder={isEdit && device?.backup_password==='has_password' ? 'saved — type to change' : 'Password'}
                   autoComplete="new-password" style={inp} />
          </Field>

          <div style={{ gridColumn:'span 2', display:'flex', gap:8, flexWrap:'wrap', alignItems:'center' }}>
            <button className="tool-btn" onClick={probe} disabled={probing}>
              {probing ? 'Probing…' : '🔍 Auto-detect'}
            </button>
            {isAruba && (
              <button className="tool-btn" onClick={testAoscx}>Test AOS-CX</button>
            )}
            <button className="tool-btn" onClick={testSnmp} disabled={snmpTesting}>
              {snmpTesting?'Testing…':'Test SNMP'}
            </button>
            {snmpTest&&(
              <span style={{fontSize:10,color:snmpTest.ok?'var(--green)':'var(--red)'}}>
                {snmpTest.text}
              </span>
            )}
            {probeMsg && (
              <span style={{ fontSize:10, color:probeMsg.ok?'var(--green)':probeMsg.ok===false?'var(--red)':'var(--t2)' }}>
                {probeMsg.text}
              </span>
            )}
            {testRes && (
              <span style={{ fontSize:10, color:testRes.ok?'var(--green)':testRes.ok===false?'var(--red)':'var(--t2)' }}>
                {testRes.text}
              </span>
            )}
          </div>
        </div>

        {error && <div style={{ color:'var(--red)', fontSize:11, marginTop:12 }}>{error}</div>}
        </div>

        <div style={{ padding:'12px 24px', borderTop:'1px solid var(--border)',
                      display:'flex', gap:8, justifyContent:'flex-end',
                      background:'rgba(0,0,0,0.2)', borderRadius:'0 0 16px 16px',
                      flexShrink:0 }}>
          <button className="tool-btn" onClick={onClose}>Cancel</button>
          <button className="tool-btn active" onClick={save} disabled={saving}>
            {saving ? 'Saving…' : isEdit ? 'Save Changes' : 'Add Device'}
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Overview ──────────────────────────────────────────────────────────────────

function Overview({ devices, onNavigate }) {
  async function deleteSelected() {
    setDeleting(true)
    for (const id of toDelete) {
      try { await fetch('/api/devices/' + id, { method:'DELETE', headers:_authHdr() }) } catch(e) {}
    }
    setToDelete([]); setDeleteMode(false); setConfirmDel(false)
    setDeleting(false); fetchDevices()
  }

  function toggleToDelete(id) {
    setToDelete(t => t.includes(id) ? t.filter(x=>x!==id) : [...t,id])
  }

  const switches = devices.filter(d => ['switch','router','ap'].includes(d.device_type))
  const up      = switches.filter(d => d.status === 'up').length
  const down    = switches.filter(d => d.status === 'down').length
  const unknown = switches.length - up - down

  return (
    <div style={{ padding:24, overflowY:'auto', height:'100%' }} className="fade-in">
      <div style={{ fontSize:18, fontWeight:700, marginBottom:20, color:'var(--t)' }}>
        Overview
      </div>

      <div style={{ display:'flex', gap:12, flexWrap:'wrap', marginBottom:24 }}>
        {[
          { label:'Total Devices', value:switches.length, color:'var(--accent2)' },
          { label:'Online',        value:up,              color:'var(--green)',  glow:true },
          { label:'Offline',       value:down,            color:'var(--red)' },
          { label:'Unknown',       value:unknown,         color:'var(--t3)' },
        ].map(c => (
          <div key={c.label} style={{ background:'rgba(255,255,255,0.04)',
                                       border:'1px solid rgba(255,255,255,0.08)',
                                       borderRadius:14, padding:'16px 20px', minWidth:140,
                                       boxShadow:'0 4px 16px rgba(0,0,0,0.3)' }}>
            <div style={{ fontSize:30, fontWeight:700, color:c.color,
                           textShadow: c.glow ? `0 0 20px ${c.color}` : 'none' }}>
              {c.value}
            </div>
            <div style={{ fontSize:10, color:'var(--t3)', marginTop:3, fontWeight:500 }}>{c.label}</div>
          </div>
        ))}
      </div>

      {switches.length === 0 ? (
        <div style={{ color:'var(--t3)', fontSize:12, padding:'40px 0', textAlign:'center' }}>
          No devices yet — go to Network to add your first switch.
        </div>
      ) : (
        <div style={{ background:'rgba(255,255,255,0.03)', border:'1px solid var(--border)',
                      borderRadius:14, overflow:'hidden', boxShadow:'0 4px 16px rgba(0,0,0,0.3)' }}>
          <table style={{ width:'100%', borderCollapse:'collapse', fontSize:12 }}>
            <thead>
              <tr style={{ background:'rgba(255,255,255,0.03)' }}>
                {['Status','Hostname','IP','Vendor','Model','Location'].map(h => (
                  <th key={h} style={{ padding:'8px 14px', textAlign:'left', fontWeight:600,
                                        fontSize:9, color:'var(--t3)', textTransform:'uppercase',
                                        letterSpacing:'0.06em', borderBottom:'1px solid var(--border)' }}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {switches.map(d => (
                <tr key={d.id} style={{ borderBottom:'1px solid rgba(255,255,255,0.04)', cursor:'pointer',
                                         transition:'background 0.1s' }}
                    onClick={() => onNavigate('network', d.id)}
                    onMouseEnter={e => e.currentTarget.style.background='rgba(255,255,255,0.04)'}
                    onMouseLeave={e => e.currentTarget.style.background='transparent'}>
                  <td style={{ padding:'8px 14px' }}>
                    <div style={{ display:'flex', alignItems:'center', gap:8 }}>
                      <StatusDot status={d.status} />
                      <span style={{ fontSize:9, fontWeight:600, textTransform:'uppercase',
                                     color: d.status==='up'?'var(--green)':d.status==='down'?'var(--red)':'var(--t3)' }}>
                        {d.status}
                      </span>
                    </div>
                  </td>
                  <td style={{ padding:'8px 14px', color:'var(--accent2)', fontWeight:600 }}>{d.hostname}</td>
                  <td style={{ padding:'8px 14px', fontFamily:'monospace', color:'var(--t2)', fontSize:11 }}>{d.ip_address}</td>
                  <td style={{ padding:'8px 14px', color:'var(--t2)' }}>{d.vendor}</td>
                  <td style={{ padding:'8px 14px', color:'var(--t3)', fontSize:11 }}>{d.model}</td>
                  <td style={{ padding:'8px 14px', color:'var(--t3)', fontSize:11 }}>{d.location}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

// ── Automated Backups ─────────────────────────────────────────────────────────

const DAYS = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun']

function AutomatedBackups({ devices }) {
  async function deleteSelected() {
    setDeleting(true)
    for (const id of toDelete) {
      try { await fetch('/api/devices/' + id, { method:'DELETE', headers:_authHdr() }) } catch(e) {}
    }
    setToDelete([]); setDeleteMode(false); setConfirmDel(false)
    setDeleting(false); fetchDevices()
  }

  function toggleToDelete(id) {
    setToDelete(t => t.includes(id) ? t.filter(x=>x!==id) : [...t,id])
  }

  const switches = devices.filter(d => ['switch','router'].includes(d.device_type))
  const [policy,  setPolicy]  = useState(null)
  const [saving,  setSaving]  = useState(false)
  const [running, setRunning] = useState(false)
  const [msg,     setMsg]     = useState(null)

  useEffect(() => {
    fetch('/api/backup-policy', {headers:_authHdr()}).then(r=>r.json()).then(setPolicy).catch(()=>{})
  }, [])

  function set(k, v) { setPolicy(p => ({ ...p, [k]: v })) }
  function toggleDay(i) {
    const days = policy.days.includes(i) ? policy.days.filter(d=>d!==i) : [...policy.days,i].sort()
    set('days', days)
  }
  function toggleDevice(id) {
    const ids = policy.device_ids.includes(id) ? policy.device_ids.filter(x=>x!==id) : [...policy.device_ids,id]
    set('device_ids', ids)
  }

  async function testSnmp() {
    setSnmpTesting(true); setSnmpTest(null)
    try {
      const r = await fetch('/api/devices/test-snmp',{
        method:'POST',headers:{..._authHdr(),'Content-Type':'application/json'},
        body:JSON.stringify({ip:form.ip_address,version:form.snmp_version||'2c',community:form.snmp_community||'public'})
      })
      const d = await r.json()
      setSnmpTest(d.ok?{ok:true,text:'✓ '+(d.sys_name||'SNMP OK')}:{ok:false,text:'✗ '+(d.detail||d.error||'No response')})
    } catch(e){setSnmpTest({ok:false,text:String(e)})}
    setSnmpTesting(false)
  }

  async function save() {
    setSaving(true); setMsg(null)
    try {
      const r = await fetch('/api/backup-policy', {
        method:'POST', headers:{..._authHdr(),'Content-Type':'application/json'},
        body: JSON.stringify(policy)
      })
      const d = await r.json()
      setPolicy(d.policy)
      setMsg({ ok:true, text:'Policy saved' })
    } catch(e) { setMsg({ ok:false, text:String(e) }) }
    setSaving(false)
  }

  async function runNow() {
    setRunning(true); setMsg(null)
    try {
      const r = await fetch('/api/backup-policy/run-now', { method:'POST', headers:_authHdr() })
      const d = await r.json()
      setMsg({ ok:d.ok, text:d.message || d.error })
    } catch(e) { setMsg({ ok:false, text:String(e) }) }
    setRunning(false)
  }

  if (!policy) return <div style={{ padding:20, color:'var(--t3)', fontSize:11 }}>Loading...</div>

  const row   = { display:'flex', alignItems:'center', gap:12, marginBottom:14 }
  const label = { fontSize:10, fontWeight:600, color:'var(--t3)', textTransform:'uppercase',
                  letterSpacing:'0.06em', minWidth:120 }
  const inp   = { background:'rgba(255,255,255,0.07)', border:'1px solid var(--border)',
                  color:'var(--t)', padding:'6px 10px', borderRadius:8,
                  fontFamily:'var(--font)', fontSize:11 }

  return (
    <div style={{ padding:24, maxWidth:640 }} className="fade-in">
      <div style={{ fontSize:14, fontWeight:700, marginBottom:20 }}>Automated Backups</div>

      <div style={{ background:'rgba(255,255,255,0.03)', border:'1px solid var(--border)',
                    borderRadius:14, padding:20, marginBottom:16 }}>

        <div style={row}>
          <div style={label}>Enabled</div>
          <label style={{ display:'flex', alignItems:'center', gap:8, cursor:'pointer' }}>
            <input type="checkbox" checked={!!policy.enabled}
                   onChange={e => set('enabled', e.target.checked)} />
            <span style={{ fontSize:11, color:'var(--t2)' }}>
              {policy.enabled ? 'Backups are scheduled' : 'Backups disabled'}
            </span>
          </label>
        </div>

        <div style={row}>
          <div style={label}>Run on</div>
          <div style={{ display:'flex', gap:5 }}>
            {DAYS.map((d,i) => (
              <button key={i} onClick={() => toggleDay(i)}
                      style={{ padding:'4px 9px', borderRadius:20, fontSize:10, fontWeight:600,
                               cursor:'pointer', border:'1px solid',
                               background: policy.days.includes(i) ? 'var(--accent)' : 'rgba(255,255,255,0.06)',
                               color:      policy.days.includes(i) ? '#fff' : 'var(--t3)',
                               borderColor:policy.days.includes(i) ? 'rgba(59,130,246,0.5)' : 'var(--border)' }}>
                {d}
              </button>
            ))}
          </div>
        </div>

        <div style={row}>
          <div style={label}>Time</div>
          <input type="time" value={policy.time} onChange={e=>set('time',e.target.value)}
                 style={{ ...inp, width:'auto' }} />
        </div>

        <div style={row}>
          <div style={label}>Retention</div>
          <div style={{ display:'flex', alignItems:'center', gap:8 }}>
            <input type="number" min={1} max={365} value={policy.retention_days}
                   onChange={e=>set('retention_days',parseInt(e.target.value)||30)}
                   style={{ ...inp, width:70 }} />
            <span style={{ fontSize:11, color:'var(--t2)' }}>days or max</span>
            <input type="number" min={1} max={500} value={policy.max_backups}
                   onChange={e=>set('max_backups',parseInt(e.target.value)||50)}
                   style={{ ...inp, width:70 }} />
            <span style={{ fontSize:11, color:'var(--t2)' }}>backups</span>
          </div>
        </div>
      </div>

      <div style={{ marginBottom:16 }}>
        <div style={{ fontSize:10, fontWeight:600, color:'var(--t3)', textTransform:'uppercase',
                      letterSpacing:'0.06em', marginBottom:10 }}>Switches to back up</div>
        {switches.length === 0 ? (
          <div style={{ fontSize:11, color:'var(--t3)' }}>No switches added yet</div>
        ) : (
          <div style={{ background:'rgba(255,255,255,0.03)', border:'1px solid var(--border)',
                        borderRadius:12, overflow:'hidden' }}>
            {switches.map(d => (
              <div key={d.id} onClick={() => toggleDevice(d.id)}
                   style={{ display:'flex', alignItems:'center', gap:10, padding:'9px 14px',
                            cursor:'pointer', borderBottom:'1px solid var(--border)',
                            background: policy.device_ids.includes(d.id) ? 'rgba(59,130,246,0.06)' : 'transparent',
                            transition:'background 0.1s' }}>
                <input type="checkbox" checked={policy.device_ids.includes(d.id)}
                       onChange={() => toggleDevice(d.id)} onClick={e=>e.stopPropagation()} />
                <StatusDot status={d.status} />
                <div>
                  <div style={{ fontSize:11, fontWeight:600 }}>{d.hostname}</div>
                  <div style={{ fontSize:9, color:'var(--t3)', fontFamily:'monospace' }}>{d.ip_address}</div>
                </div>
                <div style={{ marginLeft:'auto', fontSize:9, color:'var(--t3)' }}>{d.vendor} {d.model}</div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div style={{ display:'flex', gap:10, alignItems:'center' }}>
        <button className="tool-btn active" onClick={save} disabled={saving}>
          {saving ? 'Saving…' : 'Save Policy'}
        </button>
        <button className="tool-btn" onClick={runNow} disabled={running}>
          {running ? 'Running…' : '▶ Run Now'}
        </button>
        {msg && <span style={{ fontSize:10, color:msg.ok?'var(--green)':'var(--red)' }}>{msg.text}</span>}
      </div>
    </div>
  )
}

// ── SMTP Settings ─────────────────────────────────────────────────────────────

function SmtpSettings() {
  const [cfg,     setCfg]     = useState(null)
  const [saving,  setSaving]  = useState(false)
  const [testing, setTesting] = useState(false)
  const [testTo,  setTestTo]  = useState('')
  const [msg,     setMsg]     = useState(null)

  useEffect(() => {
    fetch('/api/smtp-config', {headers:_authHdr()}).then(r=>r.json()).then(setCfg).catch(()=>{})
  }, [])

  function set(k, v) { setCfg(c => ({ ...c, [k]: v })) }

  async function testSnmp() {
    setSnmpTesting(true); setSnmpTest(null)
    try {
      const r = await fetch('/api/devices/test-snmp',{
        method:'POST',headers:{..._authHdr(),'Content-Type':'application/json'},
        body:JSON.stringify({ip:form.ip_address,version:form.snmp_version||'2c',community:form.snmp_community||'public'})
      })
      const d = await r.json()
      setSnmpTest(d.ok?{ok:true,text:'✓ '+(d.sys_name||'SNMP OK')}:{ok:false,text:'✗ '+(d.detail||d.error||'No response')})
    } catch(e){setSnmpTest({ok:false,text:String(e)})}
    setSnmpTesting(false)
  }

  async function save() {
    setSaving(true); setMsg(null)
    try {
      await fetch('/api/smtp-config', {
        method:'POST', headers:{..._authHdr(),'Content-Type':'application/json'},
        body: JSON.stringify(cfg)
      })
      setMsg({ ok:true, text:'Settings saved' })
    } catch(e) { setMsg({ ok:false, text:String(e) }) }
    setSaving(false)
  }

  async function test() {
    if (!testTo) { setMsg({ ok:false, text:'Enter a recipient email first' }); return }
    setTesting(true); setMsg(null)
    try {
      const r = await fetch('/api/smtp-test', {
        method:'POST', headers:{..._authHdr(),'Content-Type':'application/json'},
        body: JSON.stringify({ ...cfg, to: testTo })
      })
      const d = await r.json()
      setMsg({ ok:d.ok, text:d.ok ? d.message : d.error })
    } catch(e) { setMsg({ ok:false, text:String(e) }) }
    setTesting(false)
  }

  if (!cfg) return <div style={{ color:'var(--t3)', fontSize:11 }}>Loading...</div>

  const inp = { background:'rgba(255,255,255,0.07)', border:'1px solid var(--border)',
                color:'var(--t)', padding:'7px 11px', borderRadius:8,
                fontFamily:'var(--font)', fontSize:12, width:'100%' }
  const lbl = { fontSize:10, fontWeight:600, color:'var(--t3)', textTransform:'uppercase',
                letterSpacing:'0.06em', marginBottom:5, display:'block' }

  return (
    <div style={{ maxWidth:560 }} className="fade-in">
      <div style={{ fontSize:14, fontWeight:700, marginBottom:20 }}>Email Settings</div>
      <div style={{ background:'rgba(255,255,255,0.03)', border:'1px solid var(--border)',
                    borderRadius:14, padding:20 }}>
        <label style={{ display:'flex', alignItems:'center', gap:8, cursor:'pointer', marginBottom:18 }}>
          <input type="checkbox" checked={!!cfg.enabled} onChange={e=>set('enabled',e.target.checked)} />
          <span style={{ fontSize:12, fontWeight:600 }}>Enable email notifications</span>
        </label>

        <div style={{ display:'grid', gridTemplateColumns:'1fr 100px', gap:12, marginBottom:12 }}>
          <div><span style={lbl}>SMTP Server</span>
            <input value={cfg.host||''} onChange={e=>set('host',e.target.value)}
                   placeholder="smtp.office365.com" style={inp} /></div>
          <div><span style={lbl}>Port</span>
            <input type="number" value={cfg.port||587} onChange={e=>set('port',parseInt(e.target.value)||587)}
                   style={inp} /></div>
        </div>

        <div style={{ marginBottom:12 }}>
          <span style={lbl}>TLS</span>
          <select value={cfg.tls||'starttls'} onChange={e=>set('tls',e.target.value)} style={inp}>
            <option value="starttls">STARTTLS (port 587)</option>
            <option value="ssl">SSL/TLS (port 465)</option>
            <option value="none">None</option>
          </select>
        </div>

        <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:12, marginBottom:12 }}>
          <div><span style={lbl}>Username</span>
            <input value={cfg.username==='has_password'?'':(cfg.username||'')}
                   onChange={e=>set('username',e.target.value)} autoComplete="off"
                   placeholder={cfg.username==='has_password'?'saved — type to change':'user@company.com'}
                   style={inp} /></div>
          <div><span style={lbl}>Password</span>
            <input type="password"
                   value={cfg.password==='has_password'?'':(cfg.password||'')}
                   onChange={e=>set('password',e.target.value)} autoComplete="new-password"
                   placeholder={cfg.password==='has_password'?'saved — type to change':'Password'}
                   style={inp} /></div>
        </div>

        <div style={{ marginBottom:18 }}>
          <span style={lbl}>From Address</span>
          <input value={cfg.from_addr||''} onChange={e=>set('from_addr',e.target.value)}
                 placeholder="netwatch@company.com" style={inp} />
        </div>

        <div style={{ display:'flex', gap:8, alignItems:'center', flexWrap:'wrap' }}>
          <button className="tool-btn active" onClick={save} disabled={saving}>
            {saving ? 'Saving...' : 'Save Settings'}
          </button>
          <input value={testTo} onChange={e=>setTestTo(e.target.value)}
                 placeholder="test@company.com" style={{ ...inp, width:200 }} />
          <button className="tool-btn" onClick={test} disabled={testing}>
            {testing ? 'Sending...' : 'Send Test Email'}
          </button>
        </div>
        {msg && <div style={{ marginTop:10, fontSize:10, color:msg.ok?'var(--green)':'var(--red)' }}>{msg.text}</div>}
      </div>
    </div>
  )
}

// ── Notification Profiles ─────────────────────────────────────────────────────

function NotificationProfiles({ profiles, setProfiles }) {
  const [editing, setEditing] = useState(null)
  const [saving,  setSaving]  = useState(false)
  const [msg,     setMsg]     = useState(null)

  async function testSnmp() {
    setSnmpTesting(true); setSnmpTest(null)
    try {
      const r = await fetch('/api/devices/test-snmp',{
        method:'POST',headers:{..._authHdr(),'Content-Type':'application/json'},
        body:JSON.stringify({ip:form.ip_address,version:form.snmp_version||'2c',community:form.snmp_community||'public'})
      })
      const d = await r.json()
      setSnmpTest(d.ok?{ok:true,text:'✓ '+(d.sys_name||'SNMP OK')}:{ok:false,text:'✗ '+(d.detail||d.error||'No response')})
    } catch(e){setSnmpTest({ok:false,text:String(e)})}
    setSnmpTesting(false)
  }

  async function save() {
    if (!editing) return
    setSaving(true); setMsg(null)
    try {
      const r = await fetch('/api/notification-profiles', {
        method:'POST', headers:{..._authHdr(),'Content-Type':'application/json'},
        body: JSON.stringify(editing)
      })
      const d = await r.json()
      setProfiles(p => ({ ...p, [d.id]: d.profile }))
      setEditing(null)
    } catch(e) { setMsg({ ok:false, text:String(e) }) }
    setSaving(false)
  }

  async function del(id) {
    await fetch('/api/notification-profiles/' + id, { method:'DELETE', headers:_authHdr() })
    setProfiles(p => { const n = { ...p }; delete n[id]; return n })
  }

  const inp = { background:'rgba(255,255,255,0.07)', border:'1px solid var(--border)',
                color:'var(--t)', padding:'7px 11px', borderRadius:8,
                fontFamily:'var(--font)', fontSize:12, width:'100%' }

  return (
    <div className="fade-in">
      <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:16 }}>
        <div style={{ fontSize:14, fontWeight:700, flex:1 }}>Notification Profiles</div>
        <button className="tool-btn active" style={{ fontSize:10 }}
                onClick={() => setEditing({ name:'', recipients:'', trigger_warning:false, trigger_critical:true, trigger_recovery:true })}>
          + New Profile
        </button>
      </div>

      {Object.keys(profiles).length === 0 && !editing && (
        <div style={{ fontSize:11, color:'var(--t3)', padding:'16px 0' }}>
          No profiles yet — create one to enable email alerts
        </div>
      )}

      {Object.values(profiles).map(p => (
        <div key={p.id} style={{ background:'rgba(255,255,255,0.03)', border:'1px solid var(--border)',
                                  borderRadius:12, padding:'12px 16px', marginBottom:8,
                                  display:'flex', alignItems:'center', gap:10 }}>
          <div style={{ flex:1 }}>
            <div style={{ fontSize:12, fontWeight:600 }}>{p.name}</div>
            <div style={{ fontSize:10, color:'var(--t3)', marginTop:2 }}>
              {p.recipients}
              <span style={{ marginLeft:8 }}>
                {p.trigger_critical && <span style={{ color:'var(--red)', marginRight:4 }}>Critical</span>}
                {p.trigger_warning  && <span style={{ color:'var(--amber)', marginRight:4 }}>Warning</span>}
                {p.trigger_recovery !== false && <span style={{ color:'var(--green)' }}>Recovery</span>}
              </span>
            </div>
          </div>
          <button className="tool-btn" style={{ fontSize:10 }} onClick={() => setEditing({ ...p })}>Edit</button>
          <button className="tool-btn danger" style={{ fontSize:10 }} onClick={() => del(p.id)}>Delete</button>
        </div>
      ))}

      {editing && (
        <div style={{ background:'rgba(255,255,255,0.04)', border:'1px solid var(--accent)',
                      borderRadius:12, padding:16, marginTop:8 }}>
          <div style={{ fontSize:12, fontWeight:600, marginBottom:14 }}>
            {editing.id ? 'Edit Profile' : 'New Profile'}
          </div>
          <div style={{ display:'flex', flexDirection:'column', gap:12 }}>
            <div>
              <div style={{ fontSize:10, fontWeight:600, color:'var(--t3)', textTransform:'uppercase',
                            letterSpacing:'0.06em', marginBottom:5 }}>Profile Name</div>
              <input value={editing.name||''} onChange={e=>setEditing(p=>({...p,name:e.target.value}))}
                     placeholder="Network Team" style={inp} />
            </div>
            <div>
              <div style={{ fontSize:10, fontWeight:600, color:'var(--t3)', textTransform:'uppercase',
                            letterSpacing:'0.06em', marginBottom:5 }}>Recipients</div>
              <input value={editing.recipients||''} onChange={e=>setEditing(p=>({...p,recipients:e.target.value}))}
                     placeholder="user@company.com, other@company.com" style={inp} />
            </div>
            <div style={{ display:'flex', gap:16, flexWrap:'wrap' }}>
              {[['trigger_warning','Warning','var(--amber)'],['trigger_critical','Critical','var(--red)'],['trigger_recovery','Recovery','var(--green)']].map(([k,l,c]) => (
                <label key={k} style={{ display:'flex', alignItems:'center', gap:6, cursor:'pointer', fontSize:12 }}>
                  <input type="checkbox" checked={editing[k] !== false && !!editing[k]}
                         onChange={e=>setEditing(p=>({...p,[k]:e.target.checked}))} />
                  <span style={{ color:c }}>{l}</span>
                </label>
              ))}
            </div>
            <div style={{ display:'flex', gap:8 }}>
              <button className="tool-btn active" onClick={save} disabled={saving}>
                {saving ? 'Saving...' : 'Save Profile'}
              </button>
              <button className="tool-btn" onClick={() => setEditing(null)}>Cancel</button>
              {msg && <span style={{ fontSize:10, color:'var(--red)' }}>{msg.text}</span>}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// ── Monitoring Page ───────────────────────────────────────────────────────────

function MonitoringPage({ devices }) {
  const [selected,  setSelected]  = useState(null)
  const [config,    setConfig]    = useState(null)
  const [portData,  setPortData]  = useState([])
  const [saving,    setSaving]    = useState(false)
  const [msg,       setMsg]       = useState(null)
  const [allConfig, setAllConfig] = useState({})
  const [profiles,  setProfiles]  = useState({})
  const [activeTab, setActiveTab] = useState('devices')

  useEffect(() => {
    // Only load monitoring configs when on devices tab
    if (activeTab === 'devices') {
      fetch('/api/monitoring', {headers:_authHdr()}).then(r=>r.json()).then(setAllConfig).catch(()=>{})
    }
    fetch('/api/notification-profiles', {headers:_authHdr()}).then(r=>r.json()).then(setProfiles).catch(()=>{})
  }, [activeTab])

  useEffect(() => {
    if (!selected) return
    setConfig(null); setPortData([]); setMsg(null)
    fetch('/api/devices/' + selected.id + '/monitoring', {headers:_authHdr()})
      .then(r=>r.json()).then(d => setConfig({ notification_profile:null, ...d })).catch(()=>{})
    fetch('/api/switches/' + selected.id + '/poll', {headers:_authHdr()})
      .then(r=>r.json())
      .then(d => setPortData((d.interfaces||[]).filter(i=>i.type==='system')))
      .catch(()=>{})
  }, [selected && selected.id])

  function setConf(k, v) { setConfig(c => ({ ...c, [k]: v })) }

  function togglePort(name) {
    const ports = config.monitored_ports.includes(name)
      ? config.monitored_ports.filter(p => p !== name)
      : [...config.monitored_ports, name]
    setConf('monitored_ports', ports)
  }

  async function testSnmp() {
    setSnmpTesting(true); setSnmpTest(null)
    try {
      const r = await fetch('/api/devices/test-snmp',{
        method:'POST',headers:{..._authHdr(),'Content-Type':'application/json'},
        body:JSON.stringify({ip:form.ip_address,version:form.snmp_version||'2c',community:form.snmp_community||'public'})
      })
      const d = await r.json()
      setSnmpTest(d.ok?{ok:true,text:'✓ '+(d.sys_name||'SNMP OK')}:{ok:false,text:'✗ '+(d.detail||d.error||'No response')})
    } catch(e){setSnmpTest({ok:false,text:String(e)})}
    setSnmpTesting(false)
  }

  async function save() {
    if (!selected || !config) return
    setSaving(true); setMsg(null)
    try {
      await fetch('/api/devices/' + selected.id + '/monitoring', {
        method:'POST', headers:{..._authHdr(),'Content-Type':'application/json'},
        body: JSON.stringify(config)
      })
      setMsg({ ok:true, text:'Saved' })
      fetch('/api/monitoring', {headers:_authHdr()}).then(r=>r.json()).then(setAllConfig).catch(()=>{})
    } catch(e) { setMsg({ ok:false, text:String(e) }) }
    setSaving(false)
  }

  const isMonitored = id => {
    const c = allConfig[String(id)]
    return c && (c.ping_enabled || c.port_alerts)
  }

  const warnMins  = config ? Math.floor((config.ping_warn_threshold||1) * (config.ping_interval||60) * 100 / 6000) : 0
  const errorMins = config ? Math.floor((config.ping_error_threshold||5) * (config.ping_interval||60) * 100 / 6000) : 0

  const inp = { background:'rgba(255,255,255,0.07)', border:'1px solid var(--border)',
                color:'var(--t)', padding:'6px 10px', borderRadius:8,
                fontFamily:'var(--font)', fontSize:12 }

  return (
    <div style={{ display:'flex', flexDirection:'column', height:'100%', overflow:'hidden' }}>
      {/* Sub-tabs */}
      <div style={{ display:'flex', padding:'8px 16px', gap:4, borderBottom:'1px solid var(--border)',
                    background:'rgba(255,255,255,0.02)', flexShrink:0 }}>
        {[['devices','Devices'],['smtp','Email Settings'],['profiles','Notification Profiles']].map(([k,l]) => (
          <button key={k} onClick={() => setActiveTab(k)} className="nav-tab"
                  style={{ ...(activeTab===k ? { background:'rgba(255,255,255,0.08)',
                              borderColor:'rgba(255,255,255,0.16)', color:'var(--t)' } : {}) }}>
            {l}
          </button>
        ))}
      </div>

      {activeTab === 'smtp' && (
        <div style={{ flex:1, overflow:'auto', padding:24 }}><SmtpSettings /></div>
      )}
      {activeTab === 'profiles' && (
        <div style={{ flex:1, overflow:'auto', padding:24 }}>
          <NotificationProfiles profiles={profiles} setProfiles={setProfiles} />
        </div>
      )}

      {activeTab === 'devices' && (
        <div style={{ display:'flex', flex:1, overflow:'hidden' }}>
          {/* Device sidebar */}
          <div style={{ width:240, flexShrink:0, borderRight:'1px solid var(--border)',
                        display:'flex', flexDirection:'column',
                        background:'rgba(255,255,255,0.01)' }}>
            <div style={{ padding:'10px 14px', borderBottom:'1px solid var(--border)',
                          fontSize:11, fontWeight:600, color:'var(--t3)' }}>
              Devices
            </div>
            <div style={{ flex:1, overflowY:'auto' }}>
              {devices.length === 0 && (
                <div style={{ padding:20, fontSize:10, color:'var(--t3)', textAlign:'center' }}>
                  No devices added yet
                </div>
              )}
              {devices.map(d => {
                const mon   = isMonitored(d.id)
                const isSel = selected && selected.id === d.id
                return (
                  <div key={d.id} onClick={() => setSelected(d)}
                       style={{ padding:'9px 14px', cursor:'pointer', display:'flex',
                                alignItems:'center', gap:8,
                                background: isSel ? 'rgba(255,255,255,0.06)' : 'transparent',
                                borderLeft:'2px solid ' + (isSel ? 'var(--accent2)' : 'transparent'),
                                transition:'background 0.1s' }}>
                    <span style={{ width:8, height:8, borderRadius:'50%', flexShrink:0,
                                   background: mon ? 'var(--green)' : '#334155',
                                   boxShadow: mon ? '0 0 6px rgba(52,211,153,0.5)' : 'none' }} />
                    <div style={{ flex:1, minWidth:0 }}>
                      <div style={{ fontSize:12, fontWeight:500, overflow:'hidden',
                                    textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                        {d.hostname}
                      </div>
                      <div style={{ fontSize:9, color:'var(--t3)', fontFamily:'monospace' }}>
                        {d.ip_address}
                      </div>
                    </div>
                    {mon && <span style={{ fontSize:8, color:'var(--green)', fontWeight:700 }}>ON</span>}
                  </div>
                )
              })}
            </div>
          </div>

          {/* Config panel */}
          <div style={{ flex:1, overflow:'auto', padding:24 }}>
            {!selected && (
              <div style={{ color:'var(--t3)', fontSize:12, paddingTop:40, textAlign:'center' }}>
                Select a device to configure monitoring
              </div>
            )}
            {selected && !config && (
              <div style={{ color:'var(--t3)', fontSize:11 }}>Loading...</div>
            )}
            {selected && config && (
              <div style={{ maxWidth:680 }} className="fade-in">
                <div style={{ fontSize:15, fontWeight:700, marginBottom:4 }}>{selected.hostname}</div>
                <div style={{ fontSize:10, color:'var(--t3)', fontFamily:'monospace', marginBottom:24 }}>
                  {selected.ip_address}
                </div>

                {/* Ping monitoring */}
                <div style={{ background:'rgba(255,255,255,0.03)', border:'1px solid var(--border)',
                              borderRadius:14, padding:18, marginBottom:14 }}>
                  <label style={{ display:'flex', alignItems:'center', gap:10, cursor:'pointer', marginBottom:14 }}>
                    <input type="checkbox" checked={!!config.ping_enabled}
                           onChange={e => setConf('ping_enabled', e.target.checked)} />
                    <div>
                      <div style={{ fontSize:12, fontWeight:600 }}>Ping Monitoring</div>
                      <div style={{ fontSize:10, color:'var(--t3)' }}>Alert when switch stops responding</div>
                    </div>
                  </label>
                  {config.ping_enabled && (
                    <div style={{ display:'flex', gap:20, paddingLeft:26, flexWrap:'wrap' }}>
                      <div>
                        <div style={{ fontSize:9, fontWeight:600, color:'var(--t3)', textTransform:'uppercase',
                                      letterSpacing:'0.06em', marginBottom:5 }}>Check Interval</div>
                        <div style={{ display:'flex', alignItems:'center', gap:6 }}>
                          <input type="number" min={10} max={300} value={config.ping_interval||60}
                                 onChange={e=>setConf('ping_interval',parseInt(e.target.value)||60)}
                                 style={{ ...inp, width:70 }} />
                          <span style={{ fontSize:10, color:'var(--t2)' }}>sec · 5 pings/check</span>
                        </div>
                      </div>
                      <div>
                        <div style={{ fontSize:9, fontWeight:600, color:'var(--amber)', textTransform:'uppercase',
                                      letterSpacing:'0.06em', marginBottom:5 }}>Warning After</div>
                        <div style={{ display:'flex', alignItems:'center', gap:6 }}>
                          <input type="number" min={1} max={20} value={config.ping_warn_threshold||1}
                                 onChange={e=>setConf('ping_warn_threshold',parseInt(e.target.value)||1)}
                                 style={{ ...inp, width:60 }} />
                          <span style={{ fontSize:10, color:'var(--t2)' }}>checks · approx {warnMins} min</span>
                        </div>
                      </div>
                      <div>
                        <div style={{ fontSize:9, fontWeight:600, color:'var(--red)', textTransform:'uppercase',
                                      letterSpacing:'0.06em', marginBottom:5 }}>Alert After</div>
                        <div style={{ display:'flex', alignItems:'center', gap:6 }}>
                          <input type="number" min={1} max={20} value={config.ping_error_threshold||5}
                                 onChange={e=>setConf('ping_error_threshold',parseInt(e.target.value)||5)}
                                 style={{ ...inp, width:60 }} />
                          <span style={{ fontSize:10, color:'var(--t2)' }}>checks · approx {errorMins} min</span>
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Port monitoring */}
                <div style={{ background:'rgba(255,255,255,0.03)', border:'1px solid var(--border)',
                              borderRadius:14, padding:18, marginBottom:14 }}>
                  <label style={{ display:'flex', alignItems:'center', gap:10, cursor:'pointer', marginBottom:12 }}>
                    <input type="checkbox" checked={!!config.port_alerts}
                           onChange={e => setConf('port_alerts', e.target.checked)} />
                    <div>
                      <div style={{ fontSize:12, fontWeight:600 }}>Port Change Monitoring</div>
                      <div style={{ fontSize:10, color:'var(--t3)' }}>Alert when port link state changes</div>
                    </div>
                  </label>
                  {config.port_alerts && (
                    <div style={{ paddingLeft:26 }}>
                      <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:8 }}>
                        <div style={{ fontSize:9, fontWeight:600, color:'var(--t3)', textTransform:'uppercase',
                                      letterSpacing:'0.06em', flex:1 }}>
                          Ports to Monitor
                          {config.monitored_ports.length === 0 && (
                            <span style={{ fontWeight:400, textTransform:'none', marginLeft:8 }}>— all ports</span>
                          )}
                        </div>
                        {config.monitored_ports.length > 0 && (
                          <button className="tool-btn" style={{ fontSize:9, padding:'2px 8px' }}
                                  onClick={() => setConf('monitored_ports', [])}>
                            Clear (all)
                          </button>
                        )}
                      </div>
                      {portData.length === 0 ? (
                        <div style={{ fontSize:10, color:'var(--t3)' }}>No port data — refresh switch detail first</div>
                      ) : (
                        <div style={{ display:'flex', flexWrap:'wrap', gap:5 }}>
                          {portData.map(p => {
                            const sel = config.monitored_ports.includes(p.name)
                            const up  = p.link_state === 'up'
                            return (
                              <button key={p.name} onClick={() => togglePort(p.name)}
                                      style={{ padding:'3px 8px', borderRadius:20, fontSize:10,
                                               cursor:'pointer', border:'1px solid', fontFamily:'monospace',
                                               background: sel ? 'var(--accent)' : 'rgba(255,255,255,0.06)',
                                               color:      sel ? '#fff' : up ? 'var(--t2)' : 'var(--t3)',
                                               borderColor:sel ? 'rgba(59,130,246,0.5)' : 'var(--border)',
                                               opacity: up ? 1 : 0.6 }}>
                                {p.name}
                              </button>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Notification profile */}
                <div style={{ background:'rgba(255,255,255,0.03)', border:'1px solid var(--border)',
                              borderRadius:14, padding:18, marginBottom:20 }}>
                  <div style={{ fontSize:12, fontWeight:600, marginBottom:10 }}>Notification Profile</div>
                  <select value={config.notification_profile||''}
                          onChange={e => setConf('notification_profile', e.target.value||null)}
                          style={{ ...inp, width:'100%' }}>
                    <option value="">No notifications</option>
                    {Object.values(profiles).map(p => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                </div>

                <div style={{ display:'flex', gap:10, alignItems:'center' }}>
                  <button className="tool-btn active" onClick={save} disabled={saving}>
                    {saving ? 'Saving…' : 'Save Settings'}
                  </button>
                  {msg && <span style={{ fontSize:10, color:msg.ok?'var(--green)':'var(--red)' }}>{msg.text}</span>}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

// ── Alerts Page ───────────────────────────────────────────────────────────────

const SEV_COLORS = {
  critical: { bg:'rgba(248,113,113,0.08)', border:'rgba(248,113,113,0.2)', text:'var(--red)',   dot:'var(--red)' },
  warning:  { bg:'rgba(251,191,36,0.08)',  border:'rgba(251,191,36,0.2)',  text:'var(--amber)', dot:'var(--amber)' },
  info:     { bg:'rgba(96,165,250,0.06)',  border:'rgba(96,165,250,0.15)', text:'var(--accent2)',dot:'var(--accent2)' },
}

function AlertsPage() {
  const [alerts,  setAlerts]  = useState([])
  const [filter,  setFilter]  = useState('open')
  const [loading, setLoading] = useState(false)

  async function load() {
    setLoading(true)
    try {
      const r = await fetch('/api/alerts?state=' + filter + '&limit=200', {headers:_authHdr()})
      if (r.ok) setAlerts(await r.json())
    } catch(e) {}
    setLoading(false)
  }

  useEffect(() => { load() }, [filter])

  async function ack(id)     { await fetch('/api/alerts/'+id+'/acknowledge', {method:'POST', headers:_authHdr()}); load() }
  async function resolve(id) { await fetch('/api/alerts/'+id+'/resolve',     {method:'POST', headers:_authHdr()}); load() }
  async function resolveAll() { await fetch('/api/alerts/resolve-all',        {method:'POST', headers:_authHdr()}); load() }

  return (
    <div style={{ display:'flex', flexDirection:'column', height:'100%', overflow:'hidden' }}>
      <div style={{ padding:'10px 16px', borderBottom:'1px solid var(--border)',
                    display:'flex', alignItems:'center', gap:8, flexShrink:0,
                    background:'rgba(255,255,255,0.02)' }}>
        <span style={{ fontSize:14, fontWeight:700, flex:1 }}>Alerts</span>
        {['open','acknowledged','resolved','all'].map(f => (
          <button key={f} onClick={() => setFilter(f)} className="tool-btn"
                  style={{ fontSize:10, ...(filter===f ? { background:'var(--accent)', color:'#fff',
                            borderColor:'rgba(59,130,246,0.4)' } : {}) }}>
            {f.charAt(0).toUpperCase()+f.slice(1)}
          </button>
        ))}
        <button className="tool-btn" onClick={load} style={{ fontSize:10 }}>↻</button>
        {filter==='open' && alerts.length > 0 && (
          <button className="tool-btn" onClick={resolveAll}
                  style={{ fontSize:10, color:'var(--green)', borderColor:'rgba(52,211,153,0.3)' }}>
            Resolve All
          </button>
        )}
      </div>
      <div style={{ flex:1, overflowY:'auto', padding:12 }}>
        {loading && <div style={{ color:'var(--t3)', fontSize:11, padding:20, textAlign:'center' }}>Loading...</div>}
        {!loading && alerts.length === 0 && (
          <div style={{ color:'var(--t3)', fontSize:11, padding:40, textAlign:'center' }}>
            No {filter} alerts
          </div>
        )}
        {alerts.map(a => {
          const c = SEV_COLORS[a.severity] || SEV_COLORS.info
          return (
            <div key={a.id} style={{ display:'flex', gap:10, padding:'12px 14px',
                                      marginBottom:6, borderRadius:12,
                                      background:c.bg, border:'1px solid ' + c.border,
                                      transition:'opacity 0.1s' }}>
              <div style={{ width:6, height:6, borderRadius:'50%', background:c.dot,
                             flexShrink:0, marginTop:6,
                             boxShadow: '0 0 8px ' + c.dot }} />
              <div style={{ flex:1, minWidth:0 }}>
                <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:3 }}>
                  <span style={{ fontSize:12, fontWeight:600, color:c.text }}>{a.title}</span>
                  <span style={{ fontSize:9, color:'var(--t3)', marginLeft:'auto', whiteSpace:'nowrap' }}>
                    {(a.ts||'').slice(0,16).replace('T',' ')}
                  </span>
                </div>
                <div style={{ fontSize:11, color:'var(--t2)', marginBottom:5 }}>{a.message}</div>
                <div style={{ display:'flex', gap:6, alignItems:'center' }}>
                  <span style={{ fontSize:9, color:'var(--t3)' }}>{a.hostname} · {a.category}</span>
                  {a.state==='open' && (
                    <>
                      <button className="tool-btn" style={{ fontSize:9, padding:'2px 8px' }}
                              onClick={() => ack(a.id)}>Acknowledge</button>
                      <button className="tool-btn" style={{ fontSize:9, padding:'2px 8px',
                              color:'var(--green)', borderColor:'rgba(52,211,153,0.3)' }}
                              onClick={() => resolve(a.id)}>Resolve</button>
                    </>
                  )}
                </div>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

// ── Main App ──────────────────────────────────────────────────────────────────

// ── Login Page ────────────────────────────────────────────────────────────────

function LoginPage({ onLogin }) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error,    setError]    = useState('')
  const [loading,  setLoading]  = useState(false)

  async function submit(e) {
    e.preventDefault()
    setLoading(true); setError('')
    try {
      const r = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
      })
      const d = await r.json()
      if (!r.ok) { setError(d.detail || 'Login failed'); setLoading(false); return }
      onLogin({ username: d.username, role: d.role, must_change_pw: d.must_change_pw }, d.token)
    } catch(e) { setError('Connection error'); setLoading(false) }
  }

  const inp = {
    background: 'rgba(255,255,255,0.07)', border: '1px solid var(--border)',
    color: 'var(--t)', padding: '10px 14px', borderRadius: 8,
    fontFamily: 'var(--font)', fontSize: 13, width: '100%', outline: 'none',
  }

  return (
    <div style={{ display:'flex', alignItems:'center', justifyContent:'center',
                  height:'100vh', background:'var(--bg)', fontFamily:'var(--font)' }}>
      <div style={{ width:360, padding:32, background:'rgba(255,255,255,0.04)',
                    border:'1px solid var(--border)', borderRadius:16,
                    boxShadow:'0 24px 64px rgba(0,0,0,0.6)' }}>
        <div style={{ textAlign:'center', marginBottom:28 }}>
          <div style={{ fontSize:20, fontWeight:700, color:'var(--accent2)',
                        letterSpacing:'-0.5px', marginBottom:6 }}>
            NetWatch Pro
          </div>
          <div style={{ fontSize:12, color:'var(--t3)' }}>Sign in to continue</div>
        </div>

        <form onSubmit={submit} style={{ display:'flex', flexDirection:'column', gap:14 }}>
          <div>
            <div style={{ fontSize:10, fontWeight:600, color:'var(--t3)',
                          textTransform:'uppercase', letterSpacing:'0.06em', marginBottom:6 }}>
              Username
            </div>
            <input value={username} onChange={e=>setUsername(e.target.value)}
                   placeholder="admin" autoFocus autoComplete="username" style={inp} />
          </div>
          <div>
            <div style={{ fontSize:10, fontWeight:600, color:'var(--t3)',
                          textTransform:'uppercase', letterSpacing:'0.06em', marginBottom:6 }}>
              Password
            </div>
            <input type="password" value={password} onChange={e=>setPassword(e.target.value)}
                   placeholder="••••••••" autoComplete="current-password" style={inp} />
          </div>
          {error && (
            <div style={{ fontSize:11, color:'var(--red)', textAlign:'center' }}>{error}</div>
          )}
          <button type="submit" disabled={loading || !username || !password}
                  style={{ marginTop:4, padding:'10px 0', borderRadius:20,
                           background: loading ? 'rgba(59,130,246,0.5)' : 'var(--accent)',
                           color:'#fff', border:'none', cursor:'pointer',
                           fontFamily:'var(--font)', fontSize:13, fontWeight:600,
                           boxShadow: '0 0 16px rgba(59,130,246,0.3)',
                           transition:'all 0.15s' }}>
            {loading ? 'Signing in…' : 'Sign In'}
          </button>
        </form>
      </div>
    </div>
  )
}


// ── Change Password Page ──────────────────────────────────────────────────────

function ChangePasswordPage({ username, onDone, getToken }) {
  const [current, setCurrent] = useState('')
  const [newPw,   setNewPw]   = useState('')
  const [confirm, setConfirm] = useState('')
  const [error,   setError]   = useState('')
  const [loading, setLoading] = useState(false)

  async function submit(e) {
    e.preventDefault()
    if (newPw !== confirm) { setError('Passwords do not match'); return }
    if (newPw.length < 8)  { setError('Password must be at least 8 characters'); return }
    setLoading(true); setError('')
    try {
      const r = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type':'application/json', Authorization:'Bearer '+getToken() },
        body: JSON.stringify({ current_password:current, new_password:newPw })
      })
      const d = await r.json()
      if (!r.ok) { setError(d.detail || 'Failed'); setLoading(false); return }
      onDone()
    } catch(e) { setError('Error'); setLoading(false) }
  }

  const inp = {
    background:'rgba(255,255,255,0.07)', border:'1px solid var(--border)',
    color:'var(--t)', padding:'10px 14px', borderRadius:8,
    fontFamily:'var(--font)', fontSize:13, width:'100%', outline:'none',
  }

  return (
    <div style={{ display:'flex', alignItems:'center', justifyContent:'center',
                  height:'100vh', background:'var(--bg)', fontFamily:'var(--font)' }}>
      <div style={{ width:380, padding:32, background:'rgba(255,255,255,0.04)',
                    border:'1px solid var(--amber)', borderRadius:16,
                    boxShadow:'0 24px 64px rgba(0,0,0,0.6)' }}>
        <div style={{ fontSize:16, fontWeight:700, marginBottom:8 }}>Change Password</div>
        <div style={{ fontSize:12, color:'var(--amber)', marginBottom:24 }}>
          You must change your password before continuing.
        </div>
        <form onSubmit={submit} style={{ display:'flex', flexDirection:'column', gap:14 }}>
          <div>
            <div style={{ fontSize:10, fontWeight:600, color:'var(--t3)', textTransform:'uppercase',
                          letterSpacing:'0.06em', marginBottom:6 }}>Current Password</div>
            <input type="password" value={current} onChange={e=>setCurrent(e.target.value)}
                   autoComplete="current-password" style={inp} />
          </div>
          <div>
            <div style={{ fontSize:10, fontWeight:600, color:'var(--t3)', textTransform:'uppercase',
                          letterSpacing:'0.06em', marginBottom:6 }}>New Password</div>
            <input type="password" value={newPw} onChange={e=>setNewPw(e.target.value)}
                   autoComplete="new-password" style={inp} />
          </div>
          <div>
            <div style={{ fontSize:10, fontWeight:600, color:'var(--t3)', textTransform:'uppercase',
                          letterSpacing:'0.06em', marginBottom:6 }}>Confirm New Password</div>
            <input type="password" value={confirm} onChange={e=>setConfirm(e.target.value)}
                   autoComplete="new-password" style={inp} />
          </div>
          {error && <div style={{ fontSize:11, color:'var(--red)' }}>{error}</div>}
          <button type="submit" disabled={loading}
                  style={{ padding:'10px 0', borderRadius:20, background:'var(--accent)',
                           color:'#fff', border:'none', cursor:'pointer',
                           fontFamily:'var(--font)', fontSize:13, fontWeight:600 }}>
            {loading ? 'Saving…' : 'Set New Password'}
          </button>
        </form>
      </div>
    </div>
  )
}


// ── User Management Page ──────────────────────────────────────────────────────

function UserManagementPage({ currentUser, getToken }) {
  const [users,   setUsers]   = useState([])
  const [modal,   setModal]   = useState(null)  // null | 'add' | user obj
  const [form,    setForm]    = useState({ username:'', password:'', role:'readonly', must_change_pw:true })
  const [saving,  setSaving]  = useState(false)
  const [error,   setError]   = useState('')
  const [changePw, setChangePw] = useState(false)
  const [pwForm,  setPwForm]  = useState({ current:'', new_pw:'', confirm:'' })
  const [pwError, setPwError] = useState('')

  function headers() {
    return { 'Content-Type':'application/json', Authorization:'Bearer '+getToken() }
  }

  async function load() {
    try {
      const r = await fetch('/api/users', { headers: headers() })
      if (r.ok) setUsers(await r.json())
    } catch(e) {}
  }

  useEffect(() => { load() }, [])

  async function saveUser() {
    setSaving(true); setError('')
    try {
      let r
      if (modal === 'add') {
        r = await fetch('/api/users', { method:'POST', headers:headers(), body:JSON.stringify(form) })
      } else {
        r = await fetch('/api/users/' + modal.username, { method:'PATCH', headers:headers(),
                        body:JSON.stringify({ role:form.role, password:form.password||undefined,
                                             must_change_pw:form.must_change_pw }) })
      }
      const d = await r.json()
      if (!r.ok) { setError(d.detail || 'Failed'); setSaving(false); return }
      setModal(null); load()
    } catch(e) { setError(String(e)) }
    setSaving(false)
  }

  async function deleteUser(username) {
    if (!confirm('Delete user ' + username + '?')) return
    await fetch('/api/users/' + username, { method:'DELETE', headers:headers() })
    load()
  }

  async function changeMyPassword() {
    if (pwForm.new_pw !== pwForm.confirm) { setPwError('Passwords do not match'); return }
    if (pwForm.new_pw.length < 8) { setPwError('Must be at least 8 characters'); return }
    setPwError('')
    const r = await fetch('/api/auth/change-password', {
      method:'POST', headers:headers(),
      body:JSON.stringify({ current_password:pwForm.current, new_password:pwForm.new_pw })
    })
    const d = await r.json()
    if (!r.ok) { setPwError(d.detail || 'Failed'); return }
    setChangePw(false); setPwForm({ current:'', new_pw:'', confirm:'' })
  }

  const inp = {
    background:'rgba(255,255,255,0.07)', border:'1px solid var(--border)',
    color:'var(--t)', padding:'7px 11px', borderRadius:8,
    fontFamily:'var(--font)', fontSize:12, width:'100%',
  }

  return (
    <div style={{ padding:24, maxWidth:700 }} className="fade-in">
      <div style={{ fontSize:18, fontWeight:700, marginBottom:4 }}>Account Management</div>
      <div style={{ fontSize:11, color:'var(--t3)', marginBottom:24 }}>
        Logged in as <strong style={{ color:'var(--accent2)' }}>{currentUser.username}</strong>
        {' '}({currentUser.role})
      </div>

      {/* My account */}
      <div style={{ background:'rgba(255,255,255,0.03)', border:'1px solid var(--border)',
                    borderRadius:12, padding:16, marginBottom:20 }}>
        <div style={{ fontSize:13, fontWeight:600, marginBottom:12 }}>My Account</div>
        {!changePw ? (
          <button className="tool-btn" onClick={() => setChangePw(true)} style={{ fontSize:11 }}>
            Change My Password
          </button>
        ) : (
          <div style={{ display:'flex', flexDirection:'column', gap:10, maxWidth:360 }}>
            {[['current','Current Password'],['new_pw','New Password'],['confirm','Confirm Password']].map(([k,l]) => (
              <div key={k}>
                <div style={{ fontSize:9, fontWeight:600, color:'var(--t3)', textTransform:'uppercase',
                              letterSpacing:'0.06em', marginBottom:4 }}>{l}</div>
                <input type="password" value={pwForm[k]} onChange={e=>setPwForm(p=>({...p,[k]:e.target.value}))}
                       autoComplete="new-password" style={inp} />
              </div>
            ))}
            {pwError && <div style={{ fontSize:11, color:'var(--red)' }}>{pwError}</div>}
            <div style={{ display:'flex', gap:8 }}>
              <button className="tool-btn active" onClick={changeMyPassword} style={{ fontSize:11 }}>Save</button>
              <button className="tool-btn" onClick={() => { setChangePw(false); setPwError('') }} style={{ fontSize:11 }}>Cancel</button>
            </div>
          </div>
        )}
      </div>

      {/* User list — admin only */}
      {currentUser.role === 'admin' && (
        <div style={{ background:'rgba(255,255,255,0.03)', border:'1px solid var(--border)',
                      borderRadius:12, padding:16 }}>
          <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:14 }}>
            <div style={{ fontSize:13, fontWeight:600, flex:1 }}>Users</div>
            <button className="tool-btn active" style={{ fontSize:11 }}
                    onClick={() => { setModal('add'); setForm({ username:'', password:'', role:'readonly', must_change_pw:true }); setError('') }}>
              + Add User
            </button>
          </div>

          {users.map(u => (
            <div key={u.username} style={{ display:'flex', alignItems:'center', gap:10,
                                            padding:'10px 0', borderBottom:'1px solid var(--border)' }}>
              <div style={{ flex:1 }}>
                <div style={{ fontSize:12, fontWeight:600 }}>{u.username}</div>
                <div style={{ fontSize:10, color:'var(--t3)', marginTop:2 }}>
                  <span style={{ color: u.role==='admin' ? 'var(--accent2)' : 'var(--t3)',
                                 fontWeight: u.role==='admin' ? 600 : 400 }}>{u.role}</span>
                  {u.must_change_pw && <span style={{ color:'var(--amber)', marginLeft:8 }}>must change password</span>}
                  <span style={{ marginLeft:8 }}>{u.created ? new Date(u.created).toLocaleDateString() : ''}</span>
                </div>
              </div>
              <button className="tool-btn" style={{ fontSize:10 }}
                      onClick={() => { setModal(u); setForm({ username:u.username, password:'', role:u.role, must_change_pw:u.must_change_pw }); setError('') }}>
                Edit
              </button>
              {u.username !== 'admin' && u.username !== currentUser.username && (
                <button className="tool-btn danger" style={{ fontSize:10 }}
                        onClick={() => deleteUser(u.username)}>
                  Delete
                </button>
              )}
            </div>
          ))}

          {modal && (
            <div style={{ marginTop:16, padding:16, background:'rgba(255,255,255,0.04)',
                          border:'1px solid var(--accent)', borderRadius:10 }}>
              <div style={{ fontSize:12, fontWeight:600, marginBottom:14 }}>
                {modal === 'add' ? 'Add User' : 'Edit ' + modal.username}
              </div>
              <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:12 }}>
                {modal === 'add' && (
                  <div style={{ gridColumn:'span 2' }}>
                    <div style={{ fontSize:9, fontWeight:600, color:'var(--t3)', textTransform:'uppercase',
                                  letterSpacing:'0.06em', marginBottom:4 }}>Username</div>
                    <input value={form.username} onChange={e=>setForm(f=>({...f,username:e.target.value}))}
                           placeholder="username" autoComplete="off" style={inp} />
                  </div>
                )}
                <div>
                  <div style={{ fontSize:9, fontWeight:600, color:'var(--t3)', textTransform:'uppercase',
                                letterSpacing:'0.06em', marginBottom:4 }}>
                    {modal === 'add' ? 'Password' : 'New Password (leave blank to keep)'}
                  </div>
                  <input type="password" value={form.password}
                         onChange={e=>setForm(f=>({...f,password:e.target.value}))}
                         placeholder={modal === 'add' ? 'Min 8 characters' : 'Leave blank to keep current'}
                         autoComplete="new-password" style={inp} />
                </div>
                <div>
                  <div style={{ fontSize:9, fontWeight:600, color:'var(--t3)', textTransform:'uppercase',
                                letterSpacing:'0.06em', marginBottom:4 }}>Role</div>
                  <select value={form.role} onChange={e=>setForm(f=>({...f,role:e.target.value}))} style={inp}>
                    <option value="readonly">Read Only</option>
                    <option value="admin">Admin</option>
                  </select>
                </div>
                <div style={{ gridColumn:'span 2' }}>
                  <label style={{ display:'flex', alignItems:'center', gap:8, cursor:'pointer', fontSize:12 }}>
                    <input type="checkbox" checked={!!form.must_change_pw}
                           onChange={e=>setForm(f=>({...f,must_change_pw:e.target.checked}))} />
                    Require password change on next login
                  </label>
                </div>
              </div>
              {error && <div style={{ fontSize:11, color:'var(--red)', marginTop:10 }}>{error}</div>}
              <div style={{ display:'flex', gap:8, marginTop:14 }}>
                <button className="tool-btn active" onClick={saveUser} disabled={saving} style={{ fontSize:11 }}>
                  {saving ? 'Saving…' : 'Save'}
                </button>
                <button className="tool-btn" onClick={() => setModal(null)} style={{ fontSize:11 }}>Cancel</button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}


export default function App() {
  const { devices, fetchDevices } = useStore()
  const [section,    setSection]    = useState('overview')
  const [netSub,     setNetSub]     = useState('switches')
  const [selectedId, setSelectedId] = useState(null)
  const [modal,      setModal]      = useState(null)
  const [filter,     setFilter]     = useState('')
  const [alertCount, setAlertCount] = useState(0)
  const [deleteMode,  setDeleteMode]  = useState(false)
  const [toDelete,    setToDelete]    = useState([])
  const [confirmDel,  setConfirmDel]  = useState(false)
  const [deleting,    setDeleting]    = useState(false)
  // Auth
  const [authUser,   setAuthUser]   = useState(null)    // null = not logged in
  const [authChecked,setAuthChecked]= useState(false)   // false = checking
  const [mustChangePw,setMustChangePw] = useState(false)

  // Auth token helper
  function getToken() { return localStorage.getItem('nw_token') }
  function setToken(t) { localStorage.setItem('nw_token', t) }
  function clearToken() { localStorage.removeItem('nw_token') }

  // Check if already logged in on mount
  useEffect(() => {
    const token = getToken()
    if (!token) { setAuthChecked(true); return }
    fetch('/api/auth/me', { headers: { Authorization: 'Bearer ' + token } })
      .then(r => r.ok ? r.json() : null)
      .then(u => {
        if (u) { setAuthUser(u); setMustChangePw(u.must_change_pw) }
        else clearToken()
        setAuthChecked(true)
      })
      .catch(() => { clearToken(); setAuthChecked(true) })
  }, [])

  useEffect(() => { if (authUser) fetchDevices() }, [authUser])

  useEffect(() => {
    const fetchAlertCount = () =>
      fetch('/api/alerts/count', {headers:_authHdr()}).then(r=>r.json()).then(d=>setAlertCount(d.count||0)).catch(()=>{})
    fetchAlertCount()
    const t1 = setInterval(fetchDevices,    30_000)
    const t2 = setInterval(fetchAlertCount, 30_000)
    return () => { clearInterval(t1); clearInterval(t2) }
  }, [])

  async function deleteSelected() {
    setDeleting(true)
    for (const id of toDelete) {
      try { await fetch('/api/devices/' + id, { method:'DELETE', headers:_authHdr() }) } catch(e) {}
    }
    setToDelete([]); setDeleteMode(false); setConfirmDel(false)
    setDeleting(false); fetchDevices()
  }

  function toggleToDelete(id) {
    setToDelete(t => t.includes(id) ? t.filter(x=>x!==id) : [...t,id])
  }

  const switches = devices.filter(d =>
    ['switch','router','ap'].includes(d.device_type) &&
    (!filter || d.hostname.toLowerCase().includes(filter.toLowerCase()) || d.ip_address.includes(filter))
  )

  function apiFetch(url, opts = {}) {
    const token = getToken()
    return fetch(url, {
      ...opts,
      headers: {
        ...(opts.headers || {}),
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
      }
    })
  }

  function logout() {
    clearToken()
    setAuthUser(null)
    setSection('overview')
  }

  function navigate(sec, id = null) { setSection(sec); setSelectedId(id) }

  const navItems = [
    { id:'overview',   icon:'⊞', label:'Overview' },
    { id:'network',    icon:'🖧', label:'Network' },
    { id:'monitoring', icon:'📡', label:'Monitoring' },
    { id:'alerts',     icon:'🔔', label:'Alerts', badge: alertCount },
  ]

  // ── Login page ──────────────────────────────────────────────────────────
  if (!authChecked) {
    return (
      <div style={{ display:'flex', alignItems:'center', justifyContent:'center',
                    height:'100vh', background:'var(--bg)', color:'var(--t3)',
                    fontFamily:'var(--font)', fontSize:12 }}>
        Initializing...
      </div>
    )
  }

  if (!authUser) {
    return <LoginPage onLogin={(u, t) => { setToken(t); setAuthUser(u); setMustChangePw(u.must_change_pw) }} />
  }

  if (mustChangePw) {
    return <ChangePasswordPage username={authUser.username}
                               onDone={() => setMustChangePw(false)}
                               getToken={getToken} />
  }

  return (
    <div style={{ display:'flex', flexDirection:'column', height:'100vh',
                  background:'var(--bg)', color:'var(--t)', fontFamily:'var(--font)' }}>

      {/* Top nav */}
      <div className="top-nav" style={{ display:'flex', alignItems:'center', gap:4,
                                         padding:'0 16px', height:46, flexShrink:0 }}>
        <div style={{ fontWeight:700, fontSize:13, color:'var(--accent2)',
                      marginRight:12, letterSpacing:'-0.3px' }}>
          NetWatch Pro
        </div>
        {navItems.map(item => (
          <button key={item.id}
                  onClick={() => { navigate(item.id); if(item.id==='network') setNetSub('switches') }}
                  style={{ display:'flex', alignItems:'center', gap:5,
                           padding:'5px 12px', borderRadius:20, border:'1px solid',
                           cursor:'pointer', fontSize:11, fontWeight:500,
                           fontFamily:'var(--font)', transition:'all 0.15s',
                           background: section===item.id ? 'rgba(255,255,255,0.1)' : 'transparent',
                           borderColor: section===item.id ? 'rgba(255,255,255,0.18)' : 'transparent',
                           color: section===item.id ? 'var(--t)' : 'var(--t3)' }}>
            <span>{item.icon}</span>
            <span>{item.label}</span>
            {item.badge > 0 && (
              <span className="badge badge-red">{item.badge}</span>
            )}
          </button>
        ))}
        <div style={{ marginLeft:'auto', display:'flex', alignItems:'center', gap:8 }}>
          {section !== 'users' && (
            <button className="nav-tab" onClick={() => setSection('users')}
                    style={{ fontSize:10 }}>
              👤 {authUser.username}
            </button>
          )}
          <button className="nav-tab" onClick={logout}
                  style={{ fontSize:10, color:'var(--t3)' }}>
            Sign out
          </button>
        </div>
      </div>

      {/* Body */}
      <div style={{ display:'flex', flex:1, overflow:'hidden' }}>

        {/* Network sidebar */}
        {section === 'network' && (
          <div className="sidebar" style={{ width:260, display:'flex', flexDirection:'column',
                                            flexShrink:0, overflow:'hidden' }}>
            {/* Sub-tabs */}
            <div style={{ display:'flex', borderBottom:'1px solid var(--border)', flexShrink:0 }}>
              {[['switches','Switches'],['backups','Auto Backup']].map(([k,l]) => (
                <button key={k} onClick={() => setNetSub(k)}
                        style={{ flex:1, padding:'8px 4px', fontSize:11,
                                 fontWeight: netSub===k ? 600 : 400,
                                 background:'transparent', border:'none', cursor:'pointer',
                                 color: netSub===k ? 'var(--t)' : 'var(--t3)',
                                 borderBottom:'2px solid ' + (netSub===k ? 'var(--accent2)' : 'transparent'),
                                 fontFamily:'var(--font)', transition:'all 0.15s' }}>
                  {l}
                </button>
              ))}
            </div>

            {netSub === 'switches' && (
              <>
                <div style={{ padding:'10px 12px', display:'flex', gap:6,
                              alignItems:'center', flexShrink:0 }}>
                  <input value={filter} onChange={e => setFilter(e.target.value)}
                         placeholder="Search..."
                         style={{ flex:1, background:'rgba(255,255,255,0.07)',
                                  border:'1px solid var(--border)', color:'var(--t)',
                                  padding:'5px 10px', borderRadius:20,
                                  fontFamily:'var(--font)', fontSize:11, outline:'none' }} />
                  <button className="tool-btn active"
                          style={{ padding:'4px 10px', fontSize:13, fontWeight:600 }}
                          onClick={() => { setDeleteMode(false); setToDelete([]); setModal('add') }}>+</button>
                  <button className="tool-btn"
                          style={{ padding:'4px 10px', fontSize:13, fontWeight:600,
                                   color: deleteMode ? 'var(--red)' : 'var(--t3)',
                                   borderColor: deleteMode ? 'rgba(248,113,113,0.4)' : 'var(--border)',
                                   background: deleteMode ? 'rgba(248,113,113,0.1)' : 'transparent' }}
                          onClick={() => { setDeleteMode(d=>!d); setToDelete([]) }}>−</button>
                </div>
                {deleteMode && toDelete.length > 0 && (
                  <div style={{ padding:'4px 12px', background:'rgba(248,113,113,0.08)',
                               borderBottom:'1px solid rgba(248,113,113,0.2)', flexShrink:0,
                               display:'flex', alignItems:'center', gap:8 }}>
                    <span style={{ fontSize:10, color:'var(--red)', flex:1 }}>
                      {toDelete.length} selected
                    </span>
                    <button className="tool-btn danger" style={{ fontSize:10, padding:'3px 8px' }}
                            onClick={() => setConfirmDel(true)}>
                      Delete
                    </button>
                  </div>
                )}

                <div style={{ flex:1, overflowY:'auto' }}>
                  {switches.length === 0 && (
                    <div style={{ padding:'20px 14px', fontSize:10, color:'var(--t3)', textAlign:'center' }}>
                      No devices — click + to add
                    </div>
                  )}
                  {switches.map(d => (
                    <div key={d.id}
                         onClick={() => deleteMode ? toggleToDelete(d.id) : setSelectedId(d.id)}
                         style={{ padding:'8px 14px', cursor:'pointer', display:'flex',
                                  alignItems:'center', gap:8,
                                  background: deleteMode && toDelete.includes(d.id)
                                    ? 'rgba(248,113,113,0.08)'
                                    : selectedId===d.id ? 'rgba(255,255,255,0.07)' : 'transparent',
                                  borderLeft:'2px solid ' + (
                                    deleteMode && toDelete.includes(d.id) ? 'var(--red)'
                                    : selectedId===d.id ? 'var(--accent2)' : 'transparent'),
                                  transition:'background 0.1s' }}>
                      {deleteMode ? (
                        <input type="checkbox" checked={toDelete.includes(d.id)}
                               onChange={() => toggleToDelete(d.id)}
                               onClick={e => e.stopPropagation()} />
                      ) : (
                        <StatusDot status={d.status} />
                      )}
                      <div style={{ flex:1, minWidth:0 }}>
                        <div style={{ fontSize:12, fontWeight:500, overflow:'hidden',
                                      textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                          {d.hostname}
                        </div>
                        <div style={{ fontSize:9, color:'var(--t3)', fontFamily:'monospace' }}>
                          {d.ip_address}
                        </div>
                      </div>
                      {!deleteMode && (
                        <button onClick={e => { e.stopPropagation(); setModal(d) }}
                                style={{ background:'transparent', border:'none', cursor:'pointer',
                                         color:'var(--t3)', fontSize:12, padding:'2px 4px',
                                         borderRadius:4, opacity: selectedId===d.id ? 1 : 0,
                                         transition:'opacity 0.1s' }}
                                onMouseEnter={e => e.currentTarget.style.opacity='1'}
                                onMouseLeave={e => e.currentTarget.style.opacity=selectedId===d.id?'1':'0'}>
                          ✎
                        </button>
                      )}
                    </div>
                  ))}
                </div>

                <div style={{ padding:'8px 12px', borderTop:'1px solid var(--border)', flexShrink:0 }}>
                  <button className="tool-btn" style={{ width:'100%', fontSize:10 }}
                          onClick={fetchDevices}>↻ Refresh List</button>
                </div>
              </>
            )}
          </div>
        )}

        {/* Main content */}
        <div style={{ flex:1, overflow:'hidden', display:'flex', flexDirection:'column' }}>
          {section === 'overview' && (
            <Overview devices={devices} onNavigate={navigate} />
          )}
          {section === 'alerts' && <AlertsPage />}
          {section === 'monitoring' && <MonitoringPage devices={devices} />}
          {section === 'network' && netSub === 'backups' && (
            <div style={{ flex:1, overflow:'auto' }}>
              <AutomatedBackups devices={devices} />
            </div>
          )}
          {section === 'network' && netSub === 'switches' && selectedId && (
            <SwitchDetail
              deviceId={selectedId}
              onDeviceChange={id => setSelectedId(id)}
              onEdit={id => { const d = devices.find(x => x.id === id); if(d) setModal(d) }}
            />
          )}
          {section === 'network' && netSub === 'switches' && !selectedId && (
            <div style={{ flex:1, display:'flex', alignItems:'center', justifyContent:'center',
                          color:'var(--t3)', fontSize:12 }}>
              Select a device from the sidebar
            </div>
          )}
          {section === 'users' && (
            <div style={{ flex:1, overflow:'auto' }}>
              <UserManagementPage currentUser={authUser} getToken={getToken} />
            </div>
          )}
        </div>
      </div>

      {/* Delete confirmation popup */}
      {confirmDel && (
        <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.7)',
                      display:'flex', alignItems:'center', justifyContent:'center',
                      zIndex:300, backdropFilter:'blur(8px)' }}>
          <div style={{ background:'rgba(20,20,30,0.98)', border:'1px solid rgba(248,113,113,0.3)',
                        borderRadius:14, padding:24, width:360,
                        boxShadow:'0 24px 64px rgba(0,0,0,0.8)' }}>
            <div style={{ fontSize:14, fontWeight:700, marginBottom:8 }}>Delete Devices</div>
            <div style={{ fontSize:12, color:'var(--t2)', marginBottom:16 }}>
              Are you sure you want to delete {toDelete.length} device{toDelete.length>1?'s':''}?
              This cannot be undone.
            </div>
            <div style={{ fontSize:11, color:'var(--t3)', marginBottom:20 }}>
              {switches.filter(d=>toDelete.includes(d.id)).map(d=>d.hostname).join(', ')}
            </div>
            <div style={{ display:'flex', gap:8, justifyContent:'flex-end' }}>
              <button className="tool-btn" onClick={() => setConfirmDel(false)}>Cancel</button>
              <button className="tool-btn danger" onClick={deleteSelected} disabled={deleting}>
                {deleting ? 'Deleting…' : 'Yes, Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modals */}
      {modal && (
        <DeviceModal
          device={modal === 'add' ? null : modal}
          onClose={() => setModal(null)}
          onSave={() => { setModal(null); fetchDevices() }}
        />
      )}
    </div>
  )
}
