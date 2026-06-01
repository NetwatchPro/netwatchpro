# NetWatch Pro

Agentless network and systems monitoring platform.

## Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                        NetWatch Pro                             │
├──────────────┬──────────────┬──────────────┬────────────────────┤
│ SNMP         │ Syslog       │ sFlow        │ WMI                │
│ Collector    │ Collector    │ Collector    │ Collector          │
│              │              │              │                    │
│ • IF-MIB     │ • RFC 3164   │ • v5 parser  │ • Win32_OS         │
│ • CPU/Mem    │ • RFC 5424   │ • Flow agg   │ • Win32_Processor  │
│ • LLDP-MIB   │ • UDP 514    │ • Top talkers│ • Win32_LogicalDisk│
│ • Port status│ • Severity   │ • Proto dist │ • Win32_Service    │
│ • Counters   │   filtering  │ • UDP 6343   │ • Win32_NTLogEvent │
│ • Rates      │              │              │ • Win32_Process    │
│              │              │              │ (via DCOM/impacket)│
└──────┬───────┴──────┬───────┴──────┬───────┴────────┬───────────┘
       │              │              │                │
       └──────────────┴──────────────┴────────────────┘
                              │
                       Alert Engine
                  ┌────────────────────┐
                  │ • Rule evaluation  │
                  │ • Deduplication    │
                  │ • Suppression      │
                  │ • Auto-resolve     │
                  └─────────┬──────────┘
                            │ Notify
              ┌─────────────┼─────────────┐
           Email         Teams/Slack   PagerDuty
                            │
                     ┌──────┴──────┐
                     │  FastAPI    │
                     │  REST + WS  │
                     └──────┬──────┘
                            │ WebSocket push
                     ┌──────┴──────┐
                     │  React      │
                     │  Frontend   │
                     └─────────────┘
```

## Quick Start

### 1. Clone & Configure

```bash
git clone <repo>
cd netwatch
cp .env.example .env
# Edit .env with your SNMP community, WMI credentials, SMTP settings, etc.
```

### 2. Run with Docker (recommended)

```bash
# Development (SQLite, hot reload)
docker-compose --profile dev up

# Production (TimescaleDB, nginx)
docker-compose --profile prod up -d
```

### 3. Run directly (Python)

```bash
python -m venv venv
source venv/bin/activate   # Windows: venv\Scripts\activate
pip install -r requirements.txt
python main.py
```

API: http://localhost:8000
WebSocket: ws://localhost:8000/ws
API Docs: http://localhost:8000/docs

---

## Adding Devices

### Via API
```bash
# Add a switch
curl -X POST http://localhost:8000/api/devices \
  -H "Content-Type: application/json" \
  -d '{
    "hostname": "core-sw-01",
    "ip_address": "10.0.0.1",
    "device_type": "switch",
    "snmp_community": "public"
  }'

# Add a Windows server
curl -X POST http://localhost:8000/api/devices \
  -H "Content-Type: application/json" \
  -d '{
    "hostname": "DC01",
    "ip_address": "10.0.10.10",
    "device_type": "server",
    "wmi_enabled": true
  }'
```

---

## Syslog Configuration

### Cisco IOS
```
logging host 10.0.0.254          ! NetWatch server IP
logging trap informational
logging facility local6
```

### Windows (NXLog)
```xml
<Output syslog>
  Module om_udp
  Host 10.0.0.254
  Port 514
  OutputType Syslog_RFC5424
</Output>
```

### Linux (rsyslog)
```
*.* @10.0.0.254:514
```

---

## sFlow Configuration

### Cisco IOS (requires IOS 12.4+)
```
sflow source-interface Loopback0
sflow destination 10.0.0.254 6343
sflow sample 512
sflow polling-interval 30
```

### Juniper
```
set protocols sflow polling-interval 30
set protocols sflow sample-rate ingress 512
set protocols sflow collector 10.0.0.254 udp-port 6343
```

---

## WMI Service Account Setup

The WMI collector uses DCOM/RPC — no agent required.

1. Create a domain service account: `CORP\netwatch_svc`
2. Grant WMI permissions:
   ```powershell
   # Run on each target server (or via GPO)
   $account = "CORP\netwatch_svc"
   
   # Add to Performance Monitor Users group
   Add-LocalGroupMember -Group "Performance Monitor Users" -Member $account
   
   # Grant DCOM launch/activation permissions
   # (Use Component Services > My Computer > Properties > COM Security)
   
   # Grant WMI namespace permissions
   $ns = Get-WmiObject -Namespace "root" -Class __SystemSecurity
   # Use wmimgmt.msc > root/cimv2 > Security tab > add account with Execute Methods + Enable Account
   ```
3. Set credentials in `.env`:
   ```
   WMI_DOMAIN=corp.local
   WMI_USERNAME=netwatch_svc
   WMI_PASSWORD=YourPassword
   ```

---

## Alert Rules

Default rules are seeded automatically. Customize via API:

```bash
# List rules
curl http://localhost:8000/api/alert-rules

# Modify CPU critical threshold
curl -X PATCH http://localhost:8000/api/alert-rules/1 \
  -H "Content-Type: application/json" \
  -d '{"threshold": 85, "notify_teams": true}'
```

---

## Database Schema

| Table | Description |
|-------|-------------|
| `devices` | All monitored devices |
| `interfaces` | Network interfaces with current state |
| `interface_traffic` | Time-series traffic samples |
| `device_metrics` | CPU, memory, temperature history |
| `lldp_neighbors` | LLDP neighbor discovery |
| `syslog_entries` | Received syslog messages |
| `sflow_samples` | sFlow flow records |
| `wmi_snapshots` | Full Windows server snapshots |
| `alerts` | Alert records with state |
| `alert_rules` | Alert rule configuration |

For TimescaleDB, convert time-series tables to hypertables:
```sql
SELECT create_hypertable('interface_traffic', 'ts');
SELECT create_hypertable('device_metrics', 'ts');
SELECT create_hypertable('syslog_entries', 'ts');
SELECT create_hypertable('sflow_samples', 'ts');
```

---

## API Reference

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/summary` | Dashboard summary |
| GET | `/api/devices` | All devices |
| POST | `/api/devices` | Add device |
| GET | `/api/devices/{id}/interfaces` | Port status |
| GET | `/api/interfaces/{id}/traffic` | Traffic history |
| GET | `/api/devices/{id}/metrics` | CPU/mem history |
| GET | `/api/devices/{id}/wmi/latest` | Latest WMI snapshot |
| GET | `/api/lldp` | LLDP neighbors |
| GET | `/api/lldp/rogues` | Unauthorized devices |
| GET | `/api/syslog` | Syslog entries (filterable) |
| GET | `/api/sflow/top-talkers` | Top bandwidth sources |
| GET | `/api/sflow/top-flows` | Active flows |
| GET | `/api/sflow/protocol-distribution` | Protocol breakdown |
| GET | `/api/alerts` | Alert list |
| POST | `/api/alerts/{id}/acknowledge` | Acknowledge alert |
| POST | `/api/alerts/{id}/resolve` | Resolve alert |
| GET | `/api/alert-rules` | Alert rule config |
| WS | `/ws` | Real-time push stream |

Full interactive docs at: http://localhost:8000/docs

---

## Production Notes

- Use **TimescaleDB** for the database in production for proper time-series indexing
- Run behind **nginx** for TLS termination and static file serving
- Use a dedicated **service account** for WMI with minimum required permissions
- Syslog port 514 requires root or `CAP_NET_BIND_SERVICE` — use port 1514 in dev
- Set `SNMP_COMMUNITY` to your actual read-only community string
- Configure `ALERT_SUPPRESS_MINUTES` to avoid notification storms
- For large environments (100+ devices), consider increasing `SNMP_POLL_INTERVAL`
