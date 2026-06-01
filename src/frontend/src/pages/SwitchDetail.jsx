function authHeaders() {
  const t = localStorage.getItem('nw_token')
  return t ? { Authorization: 'Bearer ' + t } : {}
}

// frontend/src/pages/SwitchDetail.jsx
import { useState, useEffect, useRef } from 'react'
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts'
import { useStore } from '../lib/store.js'

// ── Helpers ───────────────────────────────────────────────────────────────────

function fmtBytes(b) {
  if (!b) return '0 B'
  const units = ['B','KB','MB','GB','TB']
  let i = 0; let v = Number(b)
  while (v >= 1024 && i < 4) { v /= 1024; i++ }
  return v.toFixed(1) + ' ' + units[i]
}

function fmtUptime(s) {
  if (!s) return '—'
  const d = Math.floor(s/86400), h = Math.floor((s%86400)/3600),
        m = Math.floor((s%3600)/60)
  return d>0 ? `${d}d ${h}h` : h>0 ? `${h}h ${m}m` : `${m}m`
}

function shortName(n) {
  // Strip vendor prefixes only, show full port name
  return (n || '').replace(/^(GigabitEthernet|TenGigabitEthernet|FastEthernet)/i, '')
}

const STATUS = {
  up:       { bg:'#052e16', border:'#16a34a', text:'#22c55e' },  // green       — 1G up
  down:     { bg:'#111c11', border:'#2d5a2d', text:'#4a7c4a' },  // dull green  — enabled, no link
  disabled: { bg:'#450a0a', border:'#991b1b', text:'#ef4444' },  // red         — admin shutdown
  sfp:      { bg:'#042f2e', border:'#0d9488', text:'#2dd4bf' },  // teal        — 10G+ up
  error:    { bg:'#2d0a2d', border:'#a855f7', text:'#d8b4fe' },  // purple      — port errors
}

function portStatus(p) {
  const admin = (p.admin_state||'').toLowerCase()
  const link  = (p.link_state||'').toLowerCase()

  if (link === 'up') {
    if (((p.rx_errors||0) + (p.tx_errors||0)) > 0) return 'error'
    if ((p.speed_mbps||0) >= 10000) return 'sfp'
    return 'up'
  }
  // admin explicitly shut down = red
  if (admin === 'down') return 'disabled'
  // admin up, no cable = amber
  return 'down'
}

// ── Port grid ─────────────────────────────────────────────────────────────────

function PortGrid({ interfaces, selected, onSelect, sparkData = {}, onChart }) {
  const physical = (interfaces || [])
        .filter(i => {
      const n = (i.name||'').toLowerCase()
      const t = (i.type||'').toLowerCase()
      // Only show physical ports - exclude logical/virtual types
      if (['vlan','lag','loopback','tunnel','ubt'].includes(t)) return false
      if (['loopback','lo0','cpu','mgmt','oobm','tunnel'].some(x => n.includes(x))) return false
      return true
    })
    .sort((a,b) => {
      // Natural sort: 1/1/1 < 1/1/2 < ... < 1/1/9 < 1/1/10 < 1/1/11
      const parse = n => (n||'').split(/[\/,]/).map(x => {
        const num = parseInt(x); return isNaN(num) ? x : num
      })
      const pa = parse(a.name), pb = parse(b.name)
      for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
        if ((pa[i]||0) < (pb[i]||0)) return -1
        if ((pa[i]||0) > (pb[i]||0)) return 1
      }
      return 0
    })

  if (!physical.length) return (
    <div style={{padding:20,color:'var(--t3)',fontSize:11}}>
      No physical ports found — data may still be loading
    </div>
  )

  return (
    <div style={{padding:'14px 16px'}}>
      {/* Legend */}
      <div style={{display:'flex',gap:14,marginBottom:12,fontSize:9,
                    letterSpacing:'0.07em',flexWrap:'wrap',alignItems:'center'}}>
        {Object.entries({'UP (1G)':STATUS.up,'UP (10G+)':STATUS.sfp,'ADMIN UP / NO LINK':STATUS.down,
                         'ADMIN DOWN':STATUS.disabled,'ERRORS':STATUS.error}).map(([l,c])=>(
          <span key={l} style={{display:'flex',alignItems:'center',gap:4,color:'var(--t2)'}}>
            <span style={{width:10,height:10,borderRadius:2,
                           background:c.bg,border:`1px solid ${c.border}`,
                           display:'inline-block'}}/>
            {l}
          </span>
        ))}
        <span style={{marginLeft:'auto',color:'var(--t3)'}}>
          {physical.filter(p=>p.link_state==='up').length}/{physical.length} up
        </span>
      </div>

      {/* Grid — grouped by slot for stacked switches */}
      {(() => {
        const getSlot = n => { const p=(n||"").split("/"); return p.length===3?parseInt(p[0]):1 }
        const slots = [...new Set(physical.map(p=>getSlot(p.name)))].sort((a,b)=>a-b)
        const isStacked = slots.length > 1
        return (
          <div>
            {slots.map(slot => (
              <div key={slot}>
                {isStacked && (
                  <div style={{display:"flex",alignItems:"center",gap:8,margin:"10px 0 6px 0"}}>
                    <span style={{fontSize:9,fontWeight:700,color:"var(--t3)",
                                  textTransform:"uppercase",letterSpacing:"0.08em",
                                  whiteSpace:"nowrap"}}>Slot {slot}</span>
                    <div style={{flex:1,height:1,background:"var(--border)"}}/>
                  </div>
                )}
                <div style={{display:"flex",flexWrap:"wrap",gap:4}}>
                  {physical.filter(p=>getSlot(p.name)===slot).map(p => {
          const st  = portStatus(p)
          const col = STATUS[st]
          const sel = selected?.name === p.name
          return (
            <div key={p.name}
                 onClick={()=>onSelect(sel?null:p)}
                 title={`${p.name}${p.description?' — '+p.description:''}\n${(p.link_state||'').toUpperCase()} | ${p.speed_mbps?p.speed_mbps+' Mbps':'no link'}${p.access_vlan?' | VLAN '+p.access_vlan:''}`}
                 style={{
                   width:46, height:40, borderRadius:4, cursor:'pointer',
                   background: sel ? col.border+'33' : col.bg,
                   border: `${sel?2:1}px solid ${sel?'#60a5fa':col.border}`,
                   display:'flex', flexDirection:'column',
                   alignItems:'center', justifyContent:'center', gap:1,
                   transition:'transform 0.1s',
                 }}
                 onMouseEnter={e=>e.currentTarget.style.transform='scale(1.1)'}
                 onMouseLeave={e=>e.currentTarget.style.transform='scale(1)'}>
              <span style={{fontSize:8,color:col.text,fontFamily:'monospace',
                             fontWeight:700,lineHeight:1}}>
                {shortName(p.name)}
              </span>
              {p.access_vlan && (
                <span style={{fontSize:7,color:col.text,opacity:0.85,lineHeight:1,
                              fontWeight:600}}>
                  {p.access_vlan}
                </span>
              )}
            </div>
          )
                  })}
                </div>
              </div>
            ))}
          </div>
        )
      })()}

    </div>
  )
}

// ── Port detail panel ─────────────────────────────────────────────────────────

function PortPanel({ iface, onClose, sparkData = {}, onChart }) {
  if (!iface) return null
  const st  = portStatus(iface)
  const col = STATUS[st]
  const rows = [
    ['Status',      (iface.link_state||'unknown').toUpperCase()],
    ['Admin',       (iface.admin_state||'—').toUpperCase()],
    ['Speed',       iface.speed_mbps ? iface.speed_mbps+' Mbps' : '—'],
    ['Duplex',      iface.duplex||'—'],
    ['MAC',         iface.mac_address||'—'],
    ['MTU',         iface.mtu||'—'],
    ['VLAN Mode',   iface.vlan_mode||'—'],
    ['Access VLAN', iface.access_vlan||'—'],
    ['Trunk VLANs', iface.trunk_vlans?.length ? iface.trunk_vlans.slice(0,8).join(', ')+(iface.trunk_vlans.length>8?'…':'') : '—'],
    ['IP Address',  iface.ip4_address||'—'],
    ['RX Bytes',    fmtBytes(iface.rx_bytes)],
    ['TX Bytes',    fmtBytes(iface.tx_bytes)],
    ['RX Errors',   iface.rx_errors||0],
    ['TX Errors',   iface.tx_errors||0],
    ['RX Drops',    iface.rx_drops||0],
  ]
  return (
    <div style={{width:230,background:'var(--bg2)',flexShrink:0,
                  borderLeft:'1px solid var(--border)',overflow:'auto'}}>
      <div style={{padding:'10px 14px',borderBottom:'1px solid var(--border)',
                    display:'flex',justifyContent:'space-between',alignItems:'center',
                    background:'var(--bg3)'}}>
        <div>
          <div style={{color:col.text,fontWeight:700,fontSize:13,fontFamily:'monospace'}}>
            {iface.name}
          </div>
          {iface.description && (
            <div style={{color:'var(--t3)',fontSize:10,marginTop:2}}>{iface.description}</div>
          )}
        </div>
        <button onClick={onClose}
                style={{background:'none',border:'none',color:'var(--t3)',
                         cursor:'pointer',fontSize:16,lineHeight:1}}>✕</button>
      </div>
      <div style={{padding:'10px 14px'}}>
        {rows.filter(([,v])=>v!=='—'&&v!==0&&v!=='0').map(([k,v])=>(
          <div key={k} style={{display:'flex',justifyContent:'space-between',
                                padding:'3px 0',fontSize:11,
                                borderBottom:'1px solid rgba(99,179,237,0.05)'}}>
            <span style={{color:'var(--t2)'}}>{k}</span>
            <span style={{color:k==='Status'?col.text:'var(--t)',
                           fontFamily:['MAC','IP Address'].includes(k)?'monospace':'inherit',
                           fontSize:k==='MAC'?9:11}}>{v}</span>
          </div>
        ))}
        {sparkData[iface.name] && (
          <div style={{marginTop:10,paddingTop:10,borderTop:'1px solid var(--border)'}}>
            <div style={{fontSize:9,fontWeight:600,color:'var(--t3)',
                         textTransform:'uppercase',letterSpacing:'0.06em',
                         display:'flex',justifyContent:'space-between',marginBottom:6}}>
              <span>Traffic — Last Hour</span>
              <button onClick={()=>onChart&&onChart(iface.name)}
                      style={{background:'none',border:'1px solid var(--border)',
                              borderRadius:4,color:'var(--accent2)',cursor:'pointer',
                              fontSize:9,padding:'2px 6px'}}>Expand ↗</button>
            </div>
            <Sparkline points={sparkData[iface.name]} />
            <div style={{display:'flex',gap:12,marginTop:4,fontSize:9}}>
              <span style={{color:'var(--teal)'}}>● RX</span>
              <span style={{color:'var(--accent2)'}}>● TX</span>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

// ── Interface table ───────────────────────────────────────────────────────────

function InterfaceTable({ interfaces }) {
  const [filter, setFilter] = useState('')
  const rows = (interfaces||[]).filter(i =>
    !filter || i.name.toLowerCase().includes(filter.toLowerCase()) ||
    (i.description||'').toLowerCase().includes(filter.toLowerCase())
  )
  return (
    <div style={{display:'flex',flexDirection:'column',height:'100%'}}>
      <div style={{padding:'8px 14px',background:'var(--bg3)',
                    borderBottom:'1px solid var(--border)',flexShrink:0}}>
        <input value={filter} onChange={e=>setFilter(e.target.value)}
               placeholder="Filter interfaces..." 
               style={{background:'var(--bg4)',border:'1px solid var(--border)',
                        color:'var(--t)',padding:'4px 10px',borderRadius:5,
                        fontFamily:'inherit',fontSize:11,width:220,outline:'none'}}/>
      </div>
      <div style={{flex:1,overflow:'auto'}}>
        <table style={{width:'100%',borderCollapse:'collapse',fontSize:11}}>
          <thead>
            <tr style={{background:'var(--bg3)'}}>
              {['Interface','Description','Status','Speed','VLAN','RX','TX','Errors'].map(h=>(
                <th key={h} style={{padding:'6px 10px',textAlign:'left',
                                     fontWeight:600,fontSize:9,color:'var(--t2)',
                                     letterSpacing:'0.06em',textTransform:'uppercase',
                                     borderBottom:'1px solid var(--border)'}}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(i=>{
              const st = portStatus(i)
              const col = STATUS[st]
              return (
                <tr key={i.name} style={{borderBottom:'1px solid var(--border)'}}>
                  <td style={{padding:'5px 10px',fontFamily:'monospace',
                               color:'var(--accent2)',fontWeight:600,fontSize:10}}>
                    {i.name}
                  </td>
                  <td style={{padding:'5px 10px',color:'var(--t3)',fontSize:10}}>
                    {i.description||'—'}
                  </td>
                  <td style={{padding:'5px 10px'}}>
                    <span style={{padding:'2px 7px',borderRadius:20,fontSize:9,
                                   fontWeight:600,
                                   background: i.link_state==='up'?'rgba(34,197,94,0.1)'
                                             : i.admin_state==='down'?'rgba(100,116,139,0.1)'
                                             : 'rgba(239,68,68,0.1)',
                                   color: i.link_state==='up'?'#4ade80'
                                        : i.admin_state==='down'?'#64748b':'#f87171',
                                   border:`1px solid ${i.link_state==='up'?'rgba(34,197,94,0.2)'
                                         :i.admin_state==='down'?'rgba(100,116,139,0.2)':'rgba(239,68,68,0.2)'}`}}>
                      {(i.link_state||'—').toUpperCase()}
                    </span>
                  </td>
                  <td style={{padding:'5px 10px',color:'var(--t2)',
                               fontFamily:'monospace',fontSize:10}}>
                    {i.speed_mbps?i.speed_mbps+' M':'—'}
                  </td>
                  <td style={{padding:'5px 10px',color:'var(--teal)',fontSize:10}}>
                    {i.access_vlan||
                     (i.trunk_vlans?.length?'trunk':'—')}
                  </td>
                  <td style={{padding:'5px 10px',color:'var(--t3)',
                               fontFamily:'monospace',fontSize:10}}>
                    {fmtBytes(i.rx_bytes)}
                  </td>
                  <td style={{padding:'5px 10px',color:'var(--t3)',
                               fontFamily:'monospace',fontSize:10}}>
                    {fmtBytes(i.tx_bytes)}
                  </td>
                  <td style={{padding:'5px 10px',
                               color:((i.rx_errors||0)+(i.tx_errors||0))>0?'#f59e0b':'var(--t3)',
                               fontFamily:'monospace',fontSize:10}}>
                    {(i.rx_errors||0)+(i.tx_errors||0)||'—'}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ── VLAN tab ──────────────────────────────────────────────────────────────────

function VlanTab({ vlans }) {
  const rows = vlans || []
  if (!rows.length) return (
    <div style={{padding:20,color:'var(--t3)',fontSize:11}}>
      No VLAN data — requires AOS-CX REST API connection
    </div>
  )
  return (
    <div style={{overflow:'auto',height:'100%'}}>
      <table style={{width:'100%',borderCollapse:'collapse',fontSize:11}}>
        <thead>
          <tr style={{background:'var(--bg3)'}}>
            {['ID','Name','Status','Type','Interfaces'].map(h=>(
              <th key={h} style={{padding:'6px 10px',textAlign:'left',fontWeight:600,
                                   fontSize:9,color:'var(--t2)',letterSpacing:'0.06em',
                                   textTransform:'uppercase',
                                   borderBottom:'1px solid var(--border)'}}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.sort((a,b)=>a.id-b.id).map(v=>(
            <tr key={v.id} style={{borderBottom:'1px solid var(--border)'}}>
              <td style={{padding:'5px 10px',fontFamily:'monospace',
                           color:'var(--accent2)',fontWeight:700}}>{v.id}</td>
              <td style={{padding:'5px 10px',color:'var(--t)'}}>{v.name||'—'}</td>
              <td style={{padding:'5px 10px'}}>
                <span style={{padding:'2px 7px',borderRadius:20,fontSize:9,fontWeight:600,
                               background:v.admin_state==='up'?'rgba(34,197,94,0.1)':'rgba(100,116,139,0.1)',
                               color:v.admin_state==='up'?'#4ade80':'#64748b',
                               border:`1px solid ${v.admin_state==='up'?'rgba(34,197,94,0.2)':'rgba(100,116,139,0.2)'}`}}>
                  {(v.admin_state||v.status||'—').toUpperCase()}
                </span>
              </td>
              <td style={{padding:'5px 10px',color:'var(--t3)',fontSize:10}}>{v.type||'—'}</td>
              <td style={{padding:'5px 10px',color:'var(--t3)',fontSize:10}}>
                {v.interfaces?.length||'—'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// ── Hardware tab ──────────────────────────────────────────────────────────────

function HardwareTab({ fans=[], power_supplies=[], temperatures=[] }) {
  if (!fans.length && !power_supplies.length && !temperatures.length) {
    return (
      <div style={{padding:20,color:'var(--t3)',fontSize:11}}>
        Hardware data not yet available — click Refresh to poll.
        <br/>Requires AOS-CX REST API connection.
      </div>
    )
  }
  const Section = ({title,items,fields}) => items.length ? (
    <div style={{marginBottom:16}}>
      <div style={{fontSize:9,fontWeight:600,color:'var(--t2)',letterSpacing:'0.08em',
                    textTransform:'uppercase',padding:'8px 14px 4px',
                    background:'var(--bg3)',borderBottom:'1px solid var(--border)'}}>
        {title}
      </div>
      {items.map((item,i)=>{
        const ok = ['ok','good','normal'].includes((item.status||'').toLowerCase())
        return (
          <div key={i} style={{display:'flex',alignItems:'center',gap:12,
                                padding:'8px 14px',borderBottom:'1px solid var(--border)'}}>
            <span style={{width:7,height:7,borderRadius:'50%',flexShrink:0,
                           background:ok?'#22c55e':'#ef4444'}}/>
            <span style={{color:'var(--t)',fontWeight:500,fontSize:11,flex:1}}>
              {item.name}
            </span>
            {fields.map(([k,l])=>item[k]!=null?(
              <span key={k} style={{fontSize:10,color:'var(--t3)'}}>
                {l}: <span style={{color:'var(--t2)'}}>{item[k]}</span>
              </span>
            ):null)}
            <span style={{fontSize:9,padding:'2px 8px',borderRadius:20,fontWeight:600,
                           background:ok?'rgba(34,197,94,0.1)':'rgba(239,68,68,0.1)',
                           color:ok?'#4ade80':'#ef4444',
                           border:`1px solid ${ok?'rgba(34,197,94,0.2)':'rgba(239,68,68,0.2)'}`}}>
              {(item.status||'—').toUpperCase()}
            </span>
          </div>
        )
      })}
    </div>
  ) : null

  return (
    <div style={{overflow:'auto',height:'100%'}}>
      <Section title="Fans" items={fans} fields={[['rpm','RPM']]}/>
      <Section title="Power Supplies" items={power_supplies} fields={[['wattage','W']]}/>
      <Section title="Temperatures" items={temperatures}
               fields={[['temperature','°C'],['max','Max °C']]}/>
    </div>
  )
}

// ── LLDP tab ──────────────────────────────────────────────────────────────────

function LldpTab({ neighbors }) {
  // Sort by local port in natural order (1/1/1, 1/1/2, ... 1/1/10)
  const parsePort = p => (p||"").split(/[/,]/).map(n=>parseInt(n)||0)
  const rows = [...(neighbors||[])].sort((a,b)=>{
    const pa = parsePort(a.local_port), pb = parsePort(b.local_port)
    for (let i=0;i<Math.max(pa.length,pb.length);i++){
      const d=(pa[i]||0)-(pb[i]||0); if(d!==0) return d
    }
    return 0
  })
  if (!rows.length) return (
    <div style={{padding:20,color:'var(--t3)',fontSize:11}}>
      No LLDP neighbors — requires AOS-CX REST API or SNMP LLDP-MIB
    </div>
  )
  return (
    <div style={{overflow:'auto',height:'100%'}}>
      <table style={{width:'100%',borderCollapse:'collapse',fontSize:11}}>
        <thead>
          <tr style={{background:'var(--bg3)'}}>
            {['Local Port','Chassis ID','Port ID','Port Desc','Mgmt IP','System Name'].map(h=>(
              <th key={h} style={{padding:'6px 10px',textAlign:'left',fontWeight:600,
                                   fontSize:9,color:'var(--t2)',letterSpacing:'0.06em',
                                   textTransform:'uppercase',
                                   borderBottom:'1px solid var(--border)'}}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((n,i)=>(
            <tr key={i} style={{borderBottom:'1px solid var(--border)'}}>
              <td style={{padding:'5px 10px',color:'var(--teal)',
                           fontFamily:'monospace',fontSize:10}}>
                {n.local_port||'—'}
              </td>
              <td style={{padding:'5px 10px',color:'var(--t3)',
                           fontFamily:'monospace',fontSize:10}}>
                {n.chassis_id||'—'}
              </td>
              <td style={{padding:'5px 10px',color:'var(--t2)',
                           fontFamily:'monospace',fontSize:10}}>
                {n.port_id||'—'}
              </td>
              <td style={{padding:'5px 10px',color:'var(--t2)',fontSize:10}}>
                {n.port_desc||'—'}
              </td>
              <td style={{padding:'5px 10px',color:'var(--t3)',
                           fontFamily:'monospace',fontSize:10}}>
                {n.mgmt_ip||'—'}
              </td>
              <td style={{padding:'5px 10px',color:'var(--accent2)',fontWeight:600}}>
                {n.system_name||'—'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// ── Events tab ────────────────────────────────────────────────────────────────

function EventsTab({ events }) {
  const rows = events || []
  if (!rows.length) return (
    <div style={{padding:20,color:'var(--t3)',fontSize:11}}>
      No events available — requires AOS-CX REST API
    </div>
  )
  const SEV = { warning:{c:'#fbbf24',bg:'rgba(245,158,11,0.1)'},
                critical:{c:'#f87171',bg:'rgba(239,68,68,0.1)'},
                major:{c:'#f97316',bg:'rgba(249,115,22,0.1)'},
                informational:{c:'#60a5fa',bg:'rgba(59,130,246,0.1)'} }
  return (
    <div style={{overflow:'auto',height:'100%'}}>
      {rows.map((e,i)=>{
        const s = SEV[(e.severity||'').toLowerCase()] || {c:'var(--t3)',bg:'transparent'}
        return (
          <div key={i} style={{display:'flex',gap:10,padding:'7px 14px',
                                borderBottom:'1px solid var(--border)',alignItems:'flex-start'}}>
            <div style={{width:3,alignSelf:'stretch',borderRadius:2,
                          background:s.c,flexShrink:0}}/>
            <div style={{fontSize:10,color:'var(--t3)',fontFamily:'monospace',
                          flexShrink:0,minWidth:130}}>
              {(e.ts||e.timestamp||'').slice(0,19).replace('T',' ')}
            </div>
            <div style={{fontSize:9,padding:'2px 7px',borderRadius:20,fontWeight:600,
                          background:s.bg,color:s.c,flexShrink:0,minWidth:70,
                          textAlign:'center'}}>
              {(e.severity||'INFO').toUpperCase()}
            </div>
            <div style={{flex:1,fontSize:11,color:'var(--t)'}}>
              {e.message||e.msg||'—'}
            </div>
          </div>
        )
      })}
    </div>
  )
}

// ── Backup tab ────────────────────────────────────────────────────────────────

// ── Connectivity Tab (MAC + ARP) ──────────────────────────────────────────────

function ConnectivityTab({ deviceId }) {
  const [view,     setView]     = useState('arp')  // 'arp' | 'mac'
  const [arpData,  setArpData]  = useState(null)
  const [macData,  setMacData]  = useState(null)
  const [loading,  setLoading]  = useState(false)
  const [search,   setSearch]   = useState('')

  async function loadArp() {
    setLoading(true)
    try {
      const r = await fetch('/api/switches/' + deviceId + '/arp-table', {headers:authHeaders()})
      if (r.ok) setArpData(await r.json())
    } catch(e) {}
    setLoading(false)
  }

  async function loadMac() {
    setLoading(true)
    try {
      const r = await fetch('/api/switches/' + deviceId + '/mac-table', {headers:authHeaders()})
      if (r.ok) setMacData(await r.json())
    } catch(e) {}
    setLoading(false)
  }

  useEffect(() => {
    if (!deviceId) return
    if (view === 'arp' && !arpData) loadArp()
    if (view === 'mac' && !macData) loadMac()
  }, [deviceId, view])

  const sl = search.toLowerCase()
  const arpFiltered = (arpData || []).filter(e =>
    !sl || e.ip.includes(sl) || e.mac.toLowerCase().includes(sl) || e.port.toLowerCase().includes(sl)
  )
  const macFiltered = (macData || []).filter(e =>
    !sl || e.mac.toLowerCase().includes(sl) || String(e.vlan).includes(sl) || e.port.toLowerCase().includes(sl)
  )

  const thStyle = { padding:'6px 12px', textAlign:'left', fontSize:9, fontWeight:600,
                    color:'var(--t2)', textTransform:'uppercase', letterSpacing:'0.06em',
                    borderBottom:'1px solid var(--border)', background:'var(--bg3)' }
  const tdStyle = { padding:'5px 12px', fontSize:11, borderBottom:'1px solid var(--border)' }

  return (
    <div style={{display:'flex',flexDirection:'column',height:'100%',overflow:'hidden'}}>
      {/* Toolbar */}
      <div style={{padding:'8px 12px',borderBottom:'1px solid var(--border)',
                   display:'flex',gap:8,alignItems:'center',flexShrink:0,
                   background:'var(--bg2)'}}>
        {[['arp','ARP Table'],['mac','MAC Table']].map(([v,l]) => (
          <button key={v} onClick={() => setView(v)}
                  className="tool-btn"
                  style={{fontSize:10,
                          background: view===v ? 'var(--accent2)' : 'transparent',
                          color: view===v ? '#000' : 'var(--t3)'}}>
            {l}
          </button>
        ))}
        <input value={search} onChange={e => setSearch(e.target.value)}
               placeholder="Search IP, MAC, port..."
               style={{flex:1,background:'var(--bg3)',border:'1px solid var(--border)',
                       color:'var(--t)',padding:'4px 8px',borderRadius:5,
                       fontFamily:'var(--font)',fontSize:10}} />
        {(view==='arp' ? arpData : macData) === null ? (
          <button className="tool-btn active" style={{fontSize:10}}
                  onClick={() => view==='arp' ? loadArp() : loadMac()}
                  disabled={loading}>
            {loading ? 'Loading...' : 'Fetch ' + (view==='arp' ? 'ARP' : 'MAC') + ' Table'}
          </button>
        ) : (
          <button className="tool-btn" style={{fontSize:10}}
                  onClick={() => { if(view==='arp'){setArpData(null);loadArp()} else {setMacData(null);loadMac()} }}
                  disabled={loading}>
            {loading ? '...' : '↻ Refresh'}
          </button>
        )}
        <span style={{fontSize:9,color:'var(--t3)'}}>
          {(view==='arp' ? arpData : macData) && (view==='arp' ? arpFiltered.length : macFiltered.length) + ' entries'}
        </span>
      </div>

      {/* Table */}
      <div style={{flex:1,overflowY:'auto'}}>
        {loading && !arpData && !macData ? (
          <div style={{padding:20,color:'var(--t3)',fontSize:11,textAlign:'center'}}>
            Loading — this may take a moment...
          </div>
        ) : view === 'arp' ? (
          <table style={{width:'100%',borderCollapse:'collapse'}}>
            <thead>
              <tr>
                <th style={thStyle}>IP Address</th>
                <th style={thStyle}>MAC Address</th>
                <th style={thStyle}>Type</th>
                <th style={thStyle}>Port</th>
              </tr>
            </thead>
            <tbody>
              {arpFiltered.length === 0 ? (
                <tr><td colSpan={4} style={{...tdStyle,color:'var(--t3)',textAlign:'center',padding:20}}>
                  {arpData ? 'No entries found' : 'Click ↻ to load ARP table'}
                </td></tr>
              ) : arpFiltered.map((e,i) => (
                <tr key={i} style={{background:i%2===0?'transparent':'rgba(255,255,255,0.02)'}}>
                  <td style={{...tdStyle,fontFamily:'monospace',color:'var(--accent2)'}}>{e.ip}</td>
                  <td style={{...tdStyle,fontFamily:'monospace',color:'var(--t2)'}}>{e.mac}</td>
                  <td style={{...tdStyle,color:'var(--t3)',fontSize:10}}>{e.type}</td>
                  <td style={{...tdStyle,fontFamily:'monospace',color:'var(--teal)',fontSize:10}}>{e.port}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <table style={{width:'100%',borderCollapse:'collapse'}}>
            <thead>
              <tr>
                <th style={thStyle}>MAC Address</th>
                <th style={thStyle}>VLAN</th>
                <th style={thStyle}>Type</th>
                <th style={thStyle}>Port</th>
              </tr>
            </thead>
            <tbody>
              {macFiltered.length === 0 ? (
                <tr><td colSpan={4} style={{...tdStyle,color:'var(--t3)',textAlign:'center',padding:20}}>
                  {macData ? 'No entries found' : 'Click ↻ to load MAC table'}
                </td></tr>
              ) : macFiltered.map((e,i) => (
                <tr key={i} style={{background:i%2===0?'transparent':'rgba(255,255,255,0.02)'}}>
                  <td style={{...tdStyle,fontFamily:'monospace',color:'var(--t2)'}}>{e.mac}</td>
                  <td style={{...tdStyle,color:'var(--accent2)',fontWeight:600}}>{e.vlan}</td>
                  <td style={{...tdStyle,color:'var(--t3)',fontSize:10}}>{e.type}</td>
                  <td style={{...tdStyle,fontFamily:'monospace',color:'var(--teal)',fontSize:10}}>{e.port}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}


// ── Syslog Tab ────────────────────────────────────────────────────────────────

const SEVERITY_COLORS = {
  emergency:     { bg:'rgba(220,38,38,0.15)',  text:'#ef4444', label:'EMERG'  },
  alert:         { bg:'rgba(220,38,38,0.12)',  text:'#f87171', label:'ALERT'  },
  critical:      { bg:'rgba(239,68,68,0.10)',  text:'#fca5a5', label:'CRIT'   },
  error:         { bg:'rgba(239,68,68,0.08)',  text:'#ef4444', label:'ERROR'  },
  warning:       { bg:'rgba(245,158,11,0.10)', text:'#f59e0b', label:'WARN'   },
  notice:        { bg:'rgba(59,130,246,0.08)', text:'#60a5fa', label:'NOTICE' },
  informational: { bg:'transparent',           text:'var(--t2)',label:'INFO'   },
  info:          { bg:'transparent',           text:'var(--t2)',label:'INFO'   },
  debug:         { bg:'transparent',           text:'var(--t3)',label:'DEBUG'  },
}

const SEVERITY_LEVELS = ['error','warning','notice','informational','debug']

function SyslogTab({ deviceId }) {
  const [entries,  setEntries]  = useState([])
  const [severity, setSeverity] = useState('informational')
  const [search,   setSearch]   = useState('')
  const [loading,  setLoading]  = useState(false)
  const [lastPoll, setLastPoll] = useState(null)

  async function load() {
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (severity) params.set('severity', severity)
      if (search)   params.set('search',   search)
      const r = await fetch('/api/syslog/' + deviceId + '?' + params, {headers:authHeaders()})
      if (r.ok) {
        const d = await r.json()
        setEntries(Array.isArray(d) ? d : [])
        setLastPoll(new Date().toLocaleTimeString())
      }
    } catch(e) {}
    setLoading(false)
  }

  useEffect(() => {
    if (!deviceId) return
    load()
  }, [deviceId, severity])

  return (
    <div style={{display:'flex',flexDirection:'column',height:'100%',overflow:'hidden'}}>
      <div style={{padding:'8px 12px',borderBottom:'1px solid var(--border)',
                   display:'flex',gap:8,alignItems:'center',flexShrink:0,
                   background:'var(--bg2)'}}>
        <select value={severity} onChange={e => setSeverity(e.target.value)}
                style={{background:'var(--bg3)',border:'1px solid var(--border)',
                        color:'var(--t)',padding:'4px 8px',borderRadius:5,
                        fontFamily:'var(--font)',fontSize:10}}>
          {SEVERITY_LEVELS.map(s => (
            <option key={s} value={s}>
              {s === 'informational' ? 'Info & above' :
               s === 'warning'       ? 'Warning & above' :
               s === 'error'         ? 'Error & above' :
               s === 'notice'        ? 'Notice & above' : 'All (debug)'}
            </option>
          ))}
        </select>
        <input value={search} onChange={e => setSearch(e.target.value)}
               onKeyDown={e => e.key === 'Enter' && load()}
               placeholder="Search messages..."
               style={{flex:1,background:'var(--bg3)',border:'1px solid var(--border)',
                       color:'var(--t)',padding:'4px 8px',borderRadius:5,
                       fontFamily:'var(--font)',fontSize:10}} />
        <button className="tool-btn" onClick={load} style={{fontSize:10}}>
          {loading ? '...' : '↻'}
        </button>
        {lastPoll && <span style={{fontSize:9,color:'var(--t3)'}}>Updated {lastPoll}</span>}
        <span style={{fontSize:9,color:'var(--t3)'}}>{entries.length} entries</span>
      </div>
      <div style={{flex:1,overflowY:'auto',fontFamily:'monospace'}}>
        {entries.length === 0 ? (
          <div style={{padding:20,color:'var(--t3)',fontSize:11,textAlign:'center'}}>
            {loading ? 'Loading...' : 'No log entries'}
          </div>
        ) : entries.map((e,i) => {
          const sev = SEVERITY_COLORS[e.severity] || SEVERITY_COLORS.info
          return (
            <div key={i} style={{display:'flex',gap:0,
                                  borderBottom:'1px solid rgba(255,255,255,0.04)',
                                  background:i%2===0?'transparent':'rgba(255,255,255,0.01)',
                                  padding:'2px 0'}}>
              <span style={{width:140,flexShrink:0,padding:'0 10px',fontSize:9,
                             color:'var(--t3)',lineHeight:'18px',whiteSpace:'nowrap',overflow:'hidden'}}>
                {(e.ts||'').slice(0,19).replace('T',' ')}
              </span>
              <span style={{width:56,flexShrink:0,textAlign:'center',fontSize:9,fontWeight:600,
                             color:sev.text,background:sev.bg,lineHeight:'18px',
                             borderRadius:3,margin:'1px 0'}}>
                {sev.label}
              </span>
              <span style={{width:90,flexShrink:0,padding:'0 8px',fontSize:9,color:'var(--t3)',
                             lineHeight:'18px',whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis'}}>
                {e.category}
              </span>
              <span style={{flex:1,padding:'0 10px 0 0',fontSize:10,color:'var(--t2)',
                             lineHeight:'18px',wordBreak:'break-word'}}>
                {e.message}
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}


function BackupTab({ deviceId, hostname }) {
  const [backups,   setBackups]   = useState([])
  const [running,   setRunning]   = useState(false)
  const [result,    setResult]    = useState(null)
  const [selected,  setSelected]  = useState([])   // for diff: up to 2 filenames
  const [viewing,   setViewing]   = useState(null) // {filename, content}
  const [diffView,  setDiffView]  = useState(null) // {a, b, lines}
  const [loadingV,  setLoadingV]  = useState(false)
  const [notes,     setNotes]     = useState({})
  const [editNote,  setEditNote]  = useState(null) // filename being edited
  const [noteText,  setNoteText]  = useState('')

  useEffect(() => {
    if (!deviceId) return
    loadBackups()
    fetch('/api/backups/' + deviceId + '/notes', {headers:authHeaders()})
      .then(r=>r.json()).then(setNotes).catch(()=>{})
  }, [deviceId])

  async function loadBackups() {
    const r = await fetch('/api/backups/' + deviceId + '/list', {headers:authHeaders()})
    if (r.ok) setBackups(await r.json())
  }

  async function runBackup() {
    setRunning(true); setResult(null)
    try {
      const r = await fetch('/api/backups/' + deviceId + '/run-ssh', { method: 'POST', headers:authHeaders() })
      const d = await r.json()
      setResult(d)
      await loadBackups()
    } catch(e) { setResult({ ok: false, error: String(e) }) }
    setRunning(false)
  }

  async function fetchContent(filename) {
    const r = await fetch('/api/backups/' + deviceId + '/file/' + filename, {headers:authHeaders()})
    return await r.text()
  }

  async function viewBackup(filename) {
    if (viewing && viewing.filename === filename) { setViewing(null); return }
    setDiffView(null); setLoadingV(true)
    const content = await fetchContent(filename)
    setViewing({ filename, content })
    setLoadingV(false)
  }

  function toggleSelect(filename) {
    if (selected.includes(filename)) {
      setSelected(selected.filter(f => f !== filename))
    } else if (selected.length < 2) {
      setSelected([...selected, filename])
    } else {
      setSelected([selected[1], filename])
    }
  }

  async function runDiff() {
    if (selected.length !== 2) return
    setLoadingV(true); setViewing(null)
    const [contentA, contentB] = await Promise.all([
      fetchContent(selected[0]),
      fetchContent(selected[1])
    ])
    const linesA = contentA.split('\n')
    const linesB = contentB.split('\n')
    const CONTEXT = 3

    // Myers diff algorithm (proper LCS-based)
    function myersDiff(a, b) {
      const n = a.length, m = b.length
      const max = n + m
      const v = new Array(2 * max + 1).fill(0)
      const trace = []
      for (let d = 0; d <= max; d++) {
        trace.push([...v])
        for (let k = -d; k <= d; k += 2) {
          let x
          if (k === -d || (k !== d && v[k-1+max] < v[k+1+max])) {
            x = v[k+1+max]
          } else {
            x = v[k-1+max] + 1
          }
          let y = x - k
          while (x < n && y < m && a[x] === b[y]) { x++; y++ }
          v[k+max] = x
          if (x >= n && y >= m) {
            // Backtrack
            const ops = []
            let cx = n, cy = m
            for (let dd = d; dd > 0; dd--) {
              const vv = trace[dd]
              const kk = cx - cy
              let prevK
              if (kk === -dd || (kk !== dd && vv[kk-1+max] < vv[kk+1+max])) {
                prevK = kk + 1
              } else {
                prevK = kk - 1
              }
              const prevX = vv[prevK+max]
              const prevY = prevX - prevK
              while (cx > prevX + 1 && cy > prevY + 1) { ops.unshift({ type:'context', line:a[cx-1] }); cx--; cy-- }
              if (cx > prevX && cy > prevY) { ops.unshift({ type:'context', line:a[cx-1] }); cx--; cy-- }
              if (cy > prevY) { ops.unshift({ type:'added', line:b[cy-1] }); cy-- }
              else if (cx > prevX) { ops.unshift({ type:'removed', line:a[cx-1] }); cx-- }
            }
            while (cx > 0 && cy > 0) { ops.unshift({ type:'context', line:a[cx-1] }); cx--; cy-- }
            return ops
          }
        }
      }
      return []
    }

    const ops = myersDiff(linesA, linesB)

    // Keep changed lines — walk back to nearest interface/block header
    const keep = new Set()
    ops.forEach((op, idx) => {
      if (op.type === 'context') return
      // Walk back to find block header
      let headerIdx = Math.max(0, idx - CONTEXT)
      for (let k = idx - 1; k >= 0 && k >= idx - 30; k--) {
        const l = (ops[k].line || '').trimStart()
        if (l.match(/^interface |^router |^vlan |^spanning|^ip route/)) {
          headerIdx = k; break
        }
      }
      for (let k = headerIdx; k <= Math.min(ops.length-1, idx+CONTEXT); k++) keep.add(k)
    })
    const result = []
    let lastKept = -2
    ops.forEach((op, idx) => {
      if (!keep.has(idx)) return
      if (lastKept >= 0 && idx > lastKept + 1) result.push({ type: 'separator' })
      result.push(op)
      lastKept = idx
    })
    setDiffView({ a: selected[0], b: selected[1], lines: result })
    setLoadingV(false)
  }

  async function saveNote(filename) {
    await fetch('/api/backups/' + deviceId + '/notes/' + filename, {
      method: 'POST', headers: {...authHeaders(), 'Content-Type':'application/json'},
      body: JSON.stringify({ note: noteText })
    })
    setNotes(n => ({...n, [filename]: noteText}))
    setEditNote(null); setNoteText('')
  }

  function downloadBackup(filename, content) {
    const blob = new Blob([content], { type: 'text/plain' })
    const url  = URL.createObjectURL(blob)
    const a    = document.createElement('a')
    a.href = url; a.download = filename; a.click()
    URL.revokeObjectURL(url)
  }

  const canDiff = selected.length === 2

  return (
    <div style={{display:'flex',height:'100%',overflow:'hidden'}}>
      {/* Left — backup list */}
      <div style={{width:340,flexShrink:0,display:'flex',flexDirection:'column',
                   borderRight:'1px solid var(--border)',overflow:'hidden'}}>

        <div style={{padding:'10px 12px',borderBottom:'1px solid var(--border)',
                     display:'flex',alignItems:'center',gap:8,flexShrink:0}}>
          <span style={{fontSize:11,fontWeight:600,color:'var(--t2)',flex:1}}>
            Backups — {hostname}
          </span>
          {selected.length > 0 && (
            <button className="tool-btn" style={{fontSize:10,
                    color: canDiff?'#60a5fa':'var(--t3)',
                    borderColor:canDiff?'rgba(96,165,250,0.3)':'var(--border)'}}
                    onClick={runDiff} disabled={!canDiff}>
              ⬡ Diff {selected.length}/2
            </button>
          )}
          <button className="tool-btn"
                  style={{fontSize:10,color:'#22c55e',borderColor:'rgba(34,197,94,0.3)'}}
                  onClick={runBackup} disabled={running}>
            {running ? '...' : '⬇ Backup'}
          </button>
        </div>

        {result && (
          <div style={{padding:'6px 12px',fontSize:10,flexShrink:0,
                        background:result.ok?'rgba(34,197,94,0.08)':'rgba(239,68,68,0.08)',
                        color:result.ok?'#22c55e':'#ef4444',
                        borderBottom:'1px solid var(--border)'}}>
            {result.ok ? '✓ Backup saved — ' + result.filename
                       : '✗ ' + (result.detail||result.error||'Failed')}
          </div>
        )}

        {selected.length > 0 && (
          <div style={{padding:'4px 12px',fontSize:9,color:'var(--t3)',
                       borderBottom:'1px solid var(--border)',flexShrink:0}}>
            {canDiff ? 'Click ⬡ Diff to compare' : 'Select one more to compare'}
            <button onClick={() => setSelected([])}
                    style={{marginLeft:8,background:'transparent',border:'none',
                            cursor:'pointer',color:'var(--t3)',fontSize:9}}>clear</button>
          </div>
        )}

        <div style={{flex:1,overflowY:'auto',padding:8}}>
          {backups.length === 0 ? (
            <div style={{color:'var(--t3)',fontSize:11,padding:'20px 6px',textAlign:'center'}}>
              No backups yet — click Backup to create one
            </div>
          ) : backups.map((b,i) => {
            const filename  = b.filename
            const isSel     = selected.includes(filename)
            const isViewing = viewing && viewing.filename === filename
            const note      = notes[filename] || ''
            const selIdx    = selected.indexOf(filename)

            return (
              <div key={i} style={{marginBottom:6}}>
                <div style={{display:'flex',alignItems:'center',gap:6,
                             padding:'8px 10px',borderRadius:6,
                             background: isSel ? 'rgba(96,165,250,0.1)' : isViewing ? 'rgba(59,130,246,0.06)' : 'var(--bg3)',
                             border:'1px solid ' + (isSel?'rgba(96,165,250,0.4)':isViewing?'rgba(59,130,246,0.2)':'var(--border)')}}>
                  {/* Select checkbox for diff */}
                  <div onClick={() => toggleSelect(filename)}
                       style={{width:16,height:16,borderRadius:3,flexShrink:0,cursor:'pointer',
                               border:'1px solid ' + (isSel?'#60a5fa':'var(--border)'),
                               background:isSel?'#60a5fa':'transparent',
                               display:'flex',alignItems:'center',justifyContent:'center',
                               fontSize:10,color:'#000',fontWeight:700}}>
                    {isSel ? selIdx+1 : ''}
                  </div>
                  <div style={{flex:1,minWidth:0,cursor:'pointer'}}
                       onClick={() => viewBackup(filename)}>
                    <div style={{fontSize:10,fontFamily:'monospace',color:'var(--teal)',
                                 overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>
                      {filename}
                    </div>
                    <div style={{fontSize:9,color:'var(--t3)',marginTop:1}}>
                      {(b.created||'').slice(0,16).replace('T',' ')}
                      {b.size ? ' · ' + Math.round(b.size/1024*10)/10 + ' KB' : ''}
                    </div>
                    {note && (
                      <div style={{fontSize:9,color:'#f59e0b',marginTop:2,
                                   overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>
                        📝 {note}
                      </div>
                    )}
                  </div>
                  <button onClick={() => { setEditNote(filename); setNoteText(note) }}
                          style={{background:'transparent',border:'none',cursor:'pointer',
                                  color:'var(--t3)',fontSize:11,padding:'2px 4px'}}>
                    📝
                  </button>
                </div>
                {editNote === filename && (
                  <div style={{padding:'6px 10px',background:'var(--bg2)',
                               border:'1px solid var(--border)',borderTop:'none',borderRadius:'0 0 6px 6px'}}>
                    <input value={noteText} onChange={e=>setNoteText(e.target.value)}
                           placeholder="Add a note about this backup..."
                           style={{width:'100%',background:'var(--bg3)',border:'1px solid var(--border)',
                                   color:'var(--t)',padding:'4px 8px',borderRadius:4,
                                   fontFamily:'var(--font)',fontSize:10}}
                           onKeyDown={e => e.key==='Enter' && saveNote(filename)} />
                    <div style={{display:'flex',gap:6,marginTop:4}}>
                      <button className="tool-btn" style={{fontSize:9,padding:'2px 6px'}}
                              onClick={() => saveNote(filename)}>Save</button>
                      <button className="tool-btn" style={{fontSize:9,padding:'2px 6px'}}
                              onClick={() => setEditNote(null)}>Cancel</button>
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>

      {/* Right — viewer or diff */}
      {(viewing || diffView) && (
        <div style={{flex:1,display:'flex',flexDirection:'column',overflow:'hidden'}}>
          <div style={{padding:'10px 14px',borderBottom:'1px solid var(--border)',
                       display:'flex',alignItems:'center',gap:8,flexShrink:0,
                       background:'var(--bg2)'}}>
            {viewing && (
              <>
                <span style={{fontSize:10,fontFamily:'monospace',color:'var(--teal)',flex:1}}>
                  {viewing.filename}
                </span>
                <button className="tool-btn" style={{fontSize:10}}
                        onClick={() => downloadBackup(viewing.filename, viewing.content)}>
                  ⬇ Download
                </button>
              </>
            )}
            {diffView && (
              <span style={{fontSize:10,color:'var(--t2)',flex:1}}>
                Comparing: <span style={{color:'#ef4444'}}>{diffView.a}</span>
                {' → '}
                <span style={{color:'#22c55e'}}>{diffView.b}</span>
                <span style={{marginLeft:8,color:'var(--t3)'}}>
                  ({diffView.lines.filter(l=>l.type==='added').length} added,{' '}
                  {diffView.lines.filter(l=>l.type==='removed').length} removed)
                </span>
              </span>
            )}
            <button className="tool-btn" style={{fontSize:10}}
                    onClick={() => { setViewing(null); setDiffView(null) }}>✕</button>
          </div>

          {viewing && (
            <pre style={{flex:1,overflow:'auto',margin:0,padding:'12px 16px',
                         fontSize:10,fontFamily:'monospace',color:'var(--t2)',
                         background:'var(--bg)',lineHeight:1.5,
                         whiteSpace:'pre-wrap',wordBreak:'break-word'}}>
              {loadingV ? 'Loading...' : viewing.content}
            </pre>
          )}

          {diffView && (
            <div style={{flex:1,overflow:'auto',fontFamily:'monospace',fontSize:10}}>
              {diffView.lines.length === 0 ? (
                <div style={{padding:20,color:'#22c55e',textAlign:'center'}}>
                  ✓ No differences found — configs are identical
                </div>
              ) : diffView.lines.map((l,i) => (
                l.type === 'separator' ? (
                  <div key={i} style={{padding:'1px 16px',color:'var(--t3)',fontSize:9,
                                       background:'var(--bg3)',borderTop:'1px solid var(--border)',
                                       borderBottom:'1px solid var(--border)'}}>···</div>
                ) : (
                <div key={i} style={{padding:'1px 16px',display:'flex',gap:8,
                                     background:l.type==='added'?'rgba(34,197,94,0.08)':l.type==='removed'?'rgba(239,68,68,0.08)':'transparent',
                                     borderLeft:'3px solid '+(l.type==='added'?'#22c55e':l.type==='removed'?'#ef4444':'transparent'),
                                     color:l.type==='added'?'#4ade80':l.type==='removed'?'#f87171':'var(--t3)'}}>
                  <span style={{width:10,flexShrink:0,fontSize:10}}>{l.type==='added'?'+':l.type==='removed'?'-':' '}</span>
                  <span style={{fontFamily:'monospace',fontSize:10,whiteSpace:'pre-wrap',wordBreak:'break-word',flex:1}}>{l.line}</span>
                </div>)
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// ── Tabs config ───────────────────────────────────────────────────────────────

const TABS = [
  { id:'ports',    label:'Port Grid' },
  { id:'table',    label:'Interfaces' },
  { id:'vlans',    label:'VLANs' },
  { id:'lldp',        label:'LLDP' },
  { id:'connectivity', label:'Connectivity' },
  { id:'syslog',       label:'Syslog' },
  { id:'backup',   label:'Config Backup' },
]

// ── Main component ────────────────────────────────────────────────────────────

// ── Sparkline ─────────────────────────────────────────────────────────────────

function Sparkline({ points, color }) {
  if (!points || points.length < 2) return <div style={{width:60,height:20}} />
  const vals = points.map(p => p.rx_mbps + p.tx_mbps)
  const max  = Math.max(...vals, 0.001)
  const w = 60, h = 20
  const pts = vals.map((v, i) => {
    const x = (i / (vals.length - 1)) * w
    const y = h - (v / max) * (h - 2) - 1
    return `${x},${y}`
  }).join(' ')
  return (
    <svg width={w} height={h} style={{display:'block'}}>
      <polyline points={pts} fill="none"
                stroke={color||'var(--teal)'} strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  )
}


// ── Port Traffic Chart Modal ──────────────────────────────────────────────────

function PortTrafficChart({ deviceId, portName, onClose }) {
  const [points,  setPoints]  = useState([])
  const [hours,   setHours]   = useState(1)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    setLoading(true)
    fetch(`/api/switches/${deviceId}/port-history?port=${encodeURIComponent(portName)}&hours=${hours}`,
          {headers: authHeaders()})
      .then(r => r.json())
      .then(d => { setPoints(d.points || []); setLoading(false) })
      .catch(() => setLoading(false))
  }, [deviceId, portName, hours])

  const fmtTime = ts => new Date(ts).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})
  const maxY = points.length ? Math.max(0.1, ...points.map(p => Math.max(p.rx_mbps, p.tx_mbps))) * 1.2 : 1

  return (
    <div style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.7)',zIndex:200,
                 display:'flex',alignItems:'center',justifyContent:'center'}}
         onClick={onClose}>
      <div style={{background:'var(--bg)',border:'1px solid var(--border)',borderRadius:16,
                   padding:24,width:620,maxWidth:'95vw',
                   boxShadow:'0 24px 64px rgba(0,0,0,0.6)'}}
           onClick={e=>e.stopPropagation()}>
        <div style={{display:'flex',alignItems:'center',marginBottom:16,gap:12}}>
          <div style={{flex:1}}>
            <div style={{fontSize:15,fontWeight:700,fontFamily:'monospace'}}>{portName}</div>
            <div style={{fontSize:11,color:'var(--t3)'}}>Traffic History</div>
          </div>
          {[1,6,24].map(h=>(
            <button key={h} onClick={()=>setHours(h)}
                    className={'tool-btn'+(hours===h?' active':'')}
                    style={{fontSize:10,padding:'4px 10px'}}>{h}h</button>
          ))}
          <button onClick={onClose}
                  style={{background:'none',border:'none',color:'var(--t3)',
                          cursor:'pointer',fontSize:18,lineHeight:1}}>✕</button>
        </div>

        {loading ? (
          <div style={{height:200,display:'flex',alignItems:'center',justifyContent:'center',
                       color:'var(--t3)',fontSize:12}}>Loading...</div>
        ) : points.length < 2 ? (
          <div style={{height:200,display:'flex',alignItems:'center',justifyContent:'center',
                       color:'var(--t3)',fontSize:12}}>
            Not enough data yet — wait for a couple of polls
          </div>
        ) : (
          <ResponsiveContainer width="100%" height={200}>
            <LineChart data={points} margin={{top:4,right:8,bottom:4,left:8}}>
              <XAxis dataKey="ts" tickFormatter={fmtTime}
                     tick={{fill:'var(--t3)',fontSize:9}} tickLine={false} axisLine={false}
                     interval="preserveStartEnd" />
              <YAxis domain={[0,maxY]} tickFormatter={v=>v<1?v.toFixed(2):v.toFixed(1)+'M'}
                     tick={{fill:'var(--t3)',fontSize:9}} tickLine={false} axisLine={false} width={36}/>
              <Tooltip contentStyle={{background:'var(--bg)',border:'1px solid var(--border)',
                                       borderRadius:8,fontSize:11}}
                       labelFormatter={fmtTime}
                       formatter={(v,n)=>[v.toFixed(3)+' Mbps',n==='rx_mbps'?'RX':'TX']}/>
              <Line dataKey="rx_mbps" stroke="var(--teal)" dot={false} strokeWidth={1.5}
                    isAnimationActive={false}/>
              <Line dataKey="tx_mbps" stroke="var(--accent2)" dot={false} strokeWidth={1.5}
                    isAnimationActive={false}/>
            </LineChart>
          </ResponsiveContainer>
        )}
        <div style={{display:'flex',gap:16,marginTop:12,justifyContent:'center'}}>
          <span style={{fontSize:10,color:'var(--teal)'}}>● RX</span>
          <span style={{fontSize:10,color:'var(--accent2)'}}>● TX</span>
        </div>
      </div>
    </div>
  )
}


// ── Top Talkers ───────────────────────────────────────────────────────────────

function TopTalkers({ deviceId }) {
  const [talkers,  setTalkers]  = useState([])
  const [hours,    setHours]    = useState(1)
  const [loading,  setLoading]  = useState(false)
  const [expanded, setExpanded] = useState(true)

  useEffect(() => {
    if (!deviceId) return
    setLoading(true)
    fetch(`/api/switches/${deviceId}/port-history?hours=${hours}`, {headers: authHeaders()})
      .then(r => r.ok ? r.json() : null)
      .then(d => {
        if (d && d.talkers) setTalkers(d.talkers.filter(t => t.total_mbps > 0).slice(0, 10))
        setLoading(false)
      })
      .catch(() => setLoading(false))
  }, [deviceId, hours])

  if (!talkers.length && !loading) return null

  const maxMbps = talkers.length ? Math.max(...talkers.map(t => t.total_mbps), 0.01) : 1

  return (
    <div style={{
      margin: '12px 16px 0',
      background: 'rgba(255,255,255,0.02)',
      border: '1px solid var(--border)',
      borderRadius: 10,
      overflow: 'hidden',
    }}>
      {/* Header */}
      <div style={{
        display: 'flex', alignItems: 'center', gap: 10,
        padding: '8px 12px',
        background: 'rgba(255,255,255,0.03)',
        borderBottom: expanded ? '1px solid var(--border)' : 'none',
        cursor: 'pointer',
      }} onClick={() => setExpanded(e => !e)}>
        <span style={{fontSize: 10, fontWeight: 700, color: 'var(--t2)',
                      textTransform: 'uppercase', letterSpacing: '0.06em'}}>
          Top Talkers
        </span>
        <div style={{flex: 1}} />
        {[1, 6, 24].map(h => (
          <button key={h}
                  onClick={e => { e.stopPropagation(); setHours(h) }}
                  className={'tool-btn' + (hours === h ? ' active' : '')}
                  style={{fontSize: 9, padding: '2px 7px'}}>
            {h}h
          </button>
        ))}
        <span style={{fontSize: 10, color: 'var(--t3)', marginLeft: 4}}>
          {expanded ? '▲' : '▼'}
        </span>
      </div>

      {/* Table */}
      {expanded && (
        <div style={{padding: '8px 12px'}}>
          {loading ? (
            <div style={{fontSize: 10, color: 'var(--t3)', padding: '4px 0'}}>Loading...</div>
          ) : talkers.length === 0 ? (
            <div style={{fontSize: 10, color: 'var(--t3)', padding: '4px 0'}}>
              No traffic data yet — wait for a few polls
            </div>
          ) : (
            <div style={{display: 'flex', flexDirection: 'column', gap: 4}}>
              {talkers.map((t, i) => (
                <div key={t.port} style={{display: 'flex', alignItems: 'center', gap: 8}}>
                  {/* Rank */}
                  <span style={{
                    fontSize: 9, color: 'var(--t3)', width: 14,
                    textAlign: 'right', flexShrink: 0,
                  }}>{i + 1}</span>

                  {/* Port name */}
                  <span style={{
                    fontSize: 10, fontFamily: 'monospace', fontWeight: 600,
                    color: 'var(--t)', width: 70, flexShrink: 0,
                  }}>{t.port}</span>

                  {/* Bar */}
                  <div style={{flex: 1, height: 14, background: 'rgba(255,255,255,0.04)',
                               borderRadius: 3, overflow: 'hidden', position: 'relative'}}>
                    {/* TX portion */}
                    <div style={{
                      position: 'absolute', left: 0, top: 0, bottom: 0,
                      width: (t.total_mbps / maxMbps * 100) + '%',
                      background: 'var(--accent2)', opacity: 0.7,
                      borderRadius: 3,
                    }}/>
                    {/* RX portion overlay */}
                    <div style={{
                      position: 'absolute', left: 0, top: 0, bottom: 0,
                      width: (t.rx_mbps / maxMbps * 100) + '%',
                      background: 'var(--teal)', opacity: 0.9,
                      borderRadius: 3,
                    }}/>
                  </div>

                  {/* Values */}
                  <span style={{fontSize: 9, color: 'var(--teal)', width: 55,
                                textAlign: 'right', flexShrink: 0, fontFamily: 'monospace'}}>
                    ↓{t.rx_mbps < 1 ? t.rx_mbps.toFixed(2) : t.rx_mbps.toFixed(1)}M
                  </span>
                  <span style={{fontSize: 9, color: 'var(--accent2)', width: 55,
                                textAlign: 'right', flexShrink: 0, fontFamily: 'monospace'}}>
                    ↑{t.tx_mbps < 1 ? t.tx_mbps.toFixed(2) : t.tx_mbps.toFixed(1)}M
                  </span>
                  <span style={{fontSize: 9, color: 'var(--t2)', width: 60,
                                textAlign: 'right', flexShrink: 0, fontFamily: 'monospace'}}>
                    {t.total_mbps < 1 ? t.total_mbps.toFixed(2) : t.total_mbps.toFixed(1)} Mbps
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}


export default function SwitchDetail({ forcedDeviceId, deviceId: propDeviceId, onDeviceChange } = {}) {
  const { devices: _devices, fetchDevices } = useStore()
  const devices  = Array.isArray(_devices) ? _devices : []
  const switches = devices.filter(d =>
    ['switch','router','firewall'].includes(d.device_type))

  const [selId,      setSelId]      = useState(propDeviceId || forcedDeviceId || null)
  const [tab,        setTab]        = useState('ports')
  const [data,       setData]       = useState(null)
  const [loading,    setLoading]    = useState(false)
  const [selPort,    setSelPort]    = useState(null)
  const [error,      setError]      = useState('')
  const [diagResult, setDiagResult] = useState(null)
  const [chartPort,   setChartPort]   = useState(null)
  const [sparkData,   setSparkData]   = useState({})
  const pollRef                     = useRef(null)

  const device = switches.find(d => d.id === selId) || switches[0] || null

  useEffect(() => { fetchDevices && fetchDevices() }, [])

  useEffect(() => {
    const preferred = propDeviceId || forcedDeviceId
    if (preferred) {
      setSelId(preferred); setSelPort(null)
      setData(null); setError(''); setLoading(false)
    }
    else if (switches.length && !selId) setSelId(switches[0]?.id)
  }, [propDeviceId, forcedDeviceId, switches.length])

  useEffect(() => {
    if (!device) return
    fetchData(device.id)
    clearInterval(pollRef.current)
    pollRef.current = setInterval(() => fetchData(device.id), 60000)
    return () => clearInterval(pollRef.current)
  }, [device?.id])

  async function fetchSparklines(deviceId, interfaces) {
    const upPorts = (interfaces||[])
      .filter(i => i.link_state === 'up' && i.type === 'system')
      .slice(0, 20).map(i => i.name)
    if (!upPorts.length) return
    const results = {}
    await Promise.all(upPorts.map(async port => {
      try {
        const r = await fetch(
          `/api/switches/${deviceId}/port-history?port=${encodeURIComponent(port)}&hours=1`,
          {headers: authHeaders()})
        const d = await r.json()
        if (d.points && d.points.length > 1) results[port] = d.points
      } catch(e) {}
    }))
    setSparkData(results)
  }

  async function fetchData(deviceId) {
    setLoading(true); setError('')
    try {
      const r = await fetch(`/api/switches/${deviceId}/poll`, {headers:authHeaders()})
      if (!r.ok) {
        const e = await r.json().catch(() => ({}))
        setError(e.detail || `HTTP ${r.status}`)
        setData(null)
      } else {
        const d = await r.json()
        setData(d)
        if (d.error) setError(d.error)
        fetchSparklines(deviceId, d.interfaces || [])
      }
    } catch(e) { setError(String(e)) }
    setLoading(false)
  }

  async function runDiag(deviceId) {
    setDiagResult(null)
    try {
      const r = await fetch(`/api/devices/${deviceId}/diagnose`, {headers:authHeaders()})
      setDiagResult(await r.json())
    } catch(e) { setDiagResult({ error: String(e) }) }
  }

  const methodBadge = {
    aoscx:    { label:'AOS-CX REST', color:'#22c55e' },
    snmp_ssh: { label:'SNMP+SSH',    color:'#3b82f6' },
    snmp:     { label:'SNMP',        color:'#64748b' },
  }

  return (
    <div style={{display:'flex',flexDirection:'column',height:'100%'}}>

      {/* Switch selector bar */}
      <div style={{padding:'6px 14px',background:'var(--bg2)',
                    borderBottom:'1px solid var(--border)',
                    display:'flex',gap:6,alignItems:'center',
                    flexWrap:'wrap',flexShrink:0}}>
        {switches.length === 0 ? (
          <span style={{fontSize:11,color:'var(--t3)'}}>
            No switches — add one via the Network sidebar
          </span>
        ) : switches.map(d => (
          <button key={d.id}
                  className={`tool-btn ${selId===d.id?'active':''}`}
                  onClick={()=>{
                    if (d.id !== selId) {
                      setSelId(d.id); setSelPort(null); setData(null); setError('')
                      onDeviceChange && onDeviceChange(d.id)
                    }
                  }}>
            <span style={{display:'inline-block',width:7,height:7,borderRadius:'50%',
                           marginRight:5,
                           background:d.status==='up'?'#22c55e':'#ef4444'}}/>
            {d.hostname}
          </button>
        ))}

        <div style={{marginLeft:'auto',display:'flex',gap:8,alignItems:'center'}}>
          {data?.method && (() => {
            const mb = methodBadge[data.method]
            return mb ? (
              <span style={{fontSize:9,color:mb.color,
                             border:`1px solid ${mb.color}44`,
                             padding:'2px 8px',borderRadius:10}}>
                {mb.label}
              </span>
            ) : null
          })()}
          {data?.port_summary && (
            <span style={{fontSize:10,color:'var(--t3)'}}>
              <span style={{color:'#22c55e'}}>{data.port_summary.up}</span>
              /{data.port_summary.total} up
              {data.port_summary.errors > 0 && (
                <span style={{color:'#f59e0b',marginLeft:6}}>
                  {data.port_summary.errors} errors
                </span>
              )}
            </span>
          )}
          <button className="tool-btn"
                  onClick={()=>device&&fetchData(device.id)}
                  disabled={loading}>
            {loading ? '...' : '↻ Refresh'}
          </button>
          <button className="tool-btn"
                  style={{color:'#f59e0b',borderColor:'rgba(245,158,11,0.3)'}}
                  onClick={()=>device&&runDiag(device.id)}>
            🔧 Diagnose
          </button>
        </div>
      </div>

      {/* Tab bar */}
      <div style={{padding:'0 14px',background:'var(--bg2)',
                    borderBottom:'1px solid var(--border)',
                    display:'flex',gap:2,flexShrink:0,flexWrap:'wrap'}}>
        {TABS.map(t=>(
          <button key={t.id}
                  className={`nav-tab ${tab===t.id?'active':''}`}
                  style={{padding:'6px 12px',fontSize:11}}
                  onClick={()=>{setTab(t.id);setSelPort(null)}}>
            {t.label}
          </button>
        ))}
      </div>

      {/* Error banner */}
      {error && (
        <div style={{padding:'7px 16px',
                      background:'rgba(245,158,11,0.08)',
                      borderBottom:'1px solid rgba(245,158,11,0.2)',
                      fontSize:11,color:'#f59e0b',flexShrink:0}}>
          ⚠ {error}
        </div>
      )}

      {/* Diagnose panel */}
      {diagResult && (
        <div style={{padding:'10px 16px',background:'var(--bg3)',
                      borderBottom:'1px solid var(--border)',
                      fontSize:11,flexShrink:0}}>
          <div style={{fontWeight:600,color:'var(--accent2)',marginBottom:6}}>
            🔧 Diagnostic Results
            <button onClick={()=>setDiagResult(null)}
                    style={{marginLeft:10,fontSize:10,padding:'1px 6px',
                             borderRadius:4,border:'1px solid var(--border)',
                             background:'transparent',color:'var(--t3)',cursor:'pointer'}}>
              ✕
            </button>
          </div>
          <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'3px 20px'}}>
            {Object.entries(diagResult).map(([k,v])=>(
              <div key={k} style={{display:'flex',gap:8}}>
                <span style={{color:'var(--t3)',minWidth:150,fontSize:10}}>{k}:</span>
                <span style={{
                  color: v===true?'#22c55e':v===false?'#ef4444'
                       : String(v).includes('failed')||String(v).includes('error')?'#ef4444'
                       : String(v).includes('OK')||String(v).includes('connected')?'#22c55e'
                       : 'var(--t2)',
                  fontFamily:'monospace',fontSize:10,wordBreak:'break-all'
                }}>
                  {String(v)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Loading state */}
      {loading && !data && (
        <div style={{padding:20,textAlign:'center',fontSize:11,color:'var(--t3)'}}>
          Polling switch...
        </div>
      )}

      {/* Content */}
      {data && (
        <div style={{flex:1,display:'flex',overflow:'hidden'}}>
          <div style={{flex:1,overflow:'hidden',display:'flex',flexDirection:'column'}}>

            {tab==='ports' && (
              <div style={{flex:1,overflow:'auto'}}>
                <TopTalkers deviceId={device.id} />
                <PortGrid interfaces={data.interfaces||[]}
                          selected={selPort} onSelect={setSelPort}
                          sparkData={sparkData} onChart={setChartPort}/>
              </div>
            )}

            {tab==='table' && (
              <InterfaceTable interfaces={data.interfaces||[]}/>
            )}

            {tab==='vlans' && (
              <VlanTab vlans={data.vlans||[]}/>
            )}

            {tab==='lldp' && (
              <LldpTab neighbors={data.lldp_neighbors||[]}/>
            )}

            

            {tab==='connectivity' && device && (
              <ConnectivityTab deviceId={device.id}/>
            )}

            {tab==='syslog' && device && (
              <SyslogTab deviceId={device.id}/>
            )}

            {tab==='backup' && device && (
              <BackupTab deviceId={device.id} hostname={device.hostname}/>
            )}

          </div>

          {/* Port detail panel */}
          {selPort && tab!=='backup' && (
            <PortPanel iface={selPort} onClose={()=>setSelPort(null)}
                     sparkData={sparkData} onChart={setChartPort}/>
          )}
        </div>
      )}

      {chartPort && (
        <PortTrafficChart deviceId={device?.id} portName={chartPort}
                         onClose={()=>setChartPort(null)} />
      )}

      {/* No data + not loading */}
      {!data && !loading && device && (
        <div style={{flex:1,display:'flex',alignItems:'center',
                      justifyContent:'center',flexDirection:'column',gap:10}}>
          <div style={{color:'var(--t3)',fontSize:12}}>No data yet</div>
          <button className="tool-btn"
                  onClick={()=>fetchData(device.id)}>
            ↻ Poll Now
          </button>
        </div>
      )}

    </div>
  )
}