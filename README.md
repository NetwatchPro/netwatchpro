# NetWatch Pro

A modern, lightweight network monitoring application for Aruba AOS-CX switches. Built for network engineers who want fast, clean visibility into their infrastructure without the complexity of enterprise platforms.

![NetWatch Pro](https://img.shields.io/badge/version-1.0--beta-blue)
![Platform](https://img.shields.io/badge/platform-Windows-lightgrey)
![License](https://img.shields.io/badge/license-MIT-green)

## Features

- **Port Grid** — visual overview of all switch ports with live status, speed, and VLAN
- **Traffic Graphs** — per-port RX/TX Mbps sparklines and full history charts (1h/6h/24h)
- **Top Talkers** — ranked port utilization with bar charts
- **LLDP Neighbors** — connected device discovery
- **VLANs** — live VLAN table per switch
- **Syslog** — real-time event log viewer with severity filtering
- **Connectivity** — ARP and MAC address tables
- **Config Backup** — SSH-based backup with diff viewer and change notes
- **Alerts & Notifications** — email alerts via SMTP with customizable profiles
- **Multi-switch** — monitor multiple switches simultaneously
- **Stacked Switches** — slot-grouped port grid for stacked AOS-CX switches
- **Authentication** — JWT-based login with bcrypt passwords and rate limiting
- **HTTPS** — self-signed TLS certificate auto-generated on first run

## Supported Hardware

- Aruba AOS-CX 6200 series
- Aruba AOS-CX 6300 series  
- Aruba AOS-CX 8300 series
- Aruba AOS-CX 8400 series (untested)
- Any AOS-CX switch running firmware ML.10.04 or newer

## Requirements

- Windows 10 / Windows Server 2016 or newer
- AOS-CX REST API enabled on your switches
- Network access from the NetWatch machine to switch management IPs

### Enable AOS-CX REST API

```
switch(config)# https-server rest access-mode read-write
switch(config)# https-server vrf mgmt
```

## Installation

1. Download the latest installer from [Releases](https://github.com/NetwatchPro/netwatchpro/releases)
2. Run `NetWatchPro_Setup.exe`
3. Open your browser to `https://localhost:8000`
4. Default credentials: `admin` / `password` (you will be prompted to change on first login)

> **Note:** Your browser will show a security warning on first visit because the certificate is self-signed. Click Advanced → Proceed to continue. To permanently trust the certificate, install `C:\ProgramData\NetWatch Pro\certs\netwatch.crt` into your Windows Trusted Root store.

## Data Storage

All data is stored locally on the machine running NetWatch Pro:

```
C:\ProgramData\NetWatch Pro\
├── netwatch.db          # SQLite database (devices, alerts, port stats)
├── secret.key           # Encryption key for stored credentials
├── jwt_secret.key       # JWT signing key
├── users.json           # User accounts
├── certs\               # TLS certificate
├── backups\             # Switch config backups
└── path_cache\          # AOS-CX API path cache per device
```

## Building from Source

### Requirements

- Python 3.11+
- Node.js 18+
- PyInstaller
- NSIS (for installer)

### Build

```bat
cd nw_exe_build
BUILD.bat
```

This will:
1. Install Python dependencies
2. Build the React frontend
3. Package everything with PyInstaller
4. Create a Windows installer with NSIS

## Security Notes

- Switch credentials are encrypted at rest using Fernet (AES-128)
- All traffic between browser and NetWatch is encrypted via HTTPS
- Login attempts are rate limited (5 per username, 20 per IP)
- JWT tokens expire after 8 hours
- Default password must be changed on first login

## Support Development

NetWatch Pro is free and open source. If it saves you time, consider buying me a coffee!

[![Buy Me A Coffee](https://www.buymeacoffee.com/assets/img/custom_images/orange_img.png)](https://buymeacoffee.com/netwatchpro)

## Contributing

Bug reports, feature requests, and pull requests are welcome. Please open an issue first to discuss major changes.

## License

MIT License — see [LICENSE](LICENSE) for details.
