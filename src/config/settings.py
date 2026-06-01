# netwatch/config/settings.py
"""
Central configuration for NetWatch Pro.
All settings can be overridden via environment variables or a .env file.
"""

from pydantic_settings import BaseSettings
from pydantic import Field
from typing import List, Optional
import os


class Settings(BaseSettings):
    # ── Application ────────────────────────────────────────────────────────────
    app_name: str = "NetWatch Pro"
    app_version: str = "1.0.0"
    debug: bool = False
    log_level: str = "INFO"

    # ── Database ───────────────────────────────────────────────────────────────
    database_url: str = "sqlite+aiosqlite:///./netwatch.db"
    # For production TimescaleDB:
    # database_url: str = "postgresql+asyncpg://user:pass@localhost:5432/netwatch"

    # ── API Server ─────────────────────────────────────────────────────────────
    api_host: str = "0.0.0.0"
    api_port: int = 8000
    api_cors_origins: List[str] = ["http://localhost:3000", "http://localhost:5173"]

    # ── SNMP ───────────────────────────────────────────────────────────────────
    snmp_community: str = "public"
    snmp_v3_user: str = ""
    snmp_v3_auth_key: str = ""
    snmp_v3_priv_key: str = ""
    snmp_port: int = 161
    snmp_timeout: int = 5
    snmp_retries: int = 2
    snmp_poll_interval: int = 60          # seconds between full polls
    snmp_interface_poll_interval: int = 30

    # ── Syslog ─────────────────────────────────────────────────────────────────
    syslog_host: str = "0.0.0.0"
    syslog_port: int = 514
    syslog_max_queue: int = 10_000
    syslog_retention_days: int = 30

    # ── sFlow ──────────────────────────────────────────────────────────────────
    sflow_host: str = "0.0.0.0"
    sflow_port: int = 6343
    sflow_max_queue: int = 50_000
    sflow_top_n: int = 20                 # top talkers to track
    sflow_retention_hours: int = 24

    # ── WMI ────────────────────────────────────────────────────────────────────
    wmi_domain: str = ""
    wmi_username: str = ""
    wmi_password: str = ""
    wmi_poll_interval: int = 60
    wmi_timeout: int = 30

    # ── LLDP ───────────────────────────────────────────────────────────────────
    lldp_poll_interval: int = 300         # 5 minutes

    # ── Alerting ───────────────────────────────────────────────────────────────
    # Email
    smtp_host: str = "localhost"
    smtp_port: int = 587
    smtp_username: str = ""
    smtp_password: str = ""
    smtp_use_tls: bool = True
    alert_from_email: str = "netwatch@company.local"
    alert_to_emails: List[str] = []

    # Microsoft Teams
    teams_webhook_url: str = ""

    # Slack
    slack_webhook_url: str = ""

    # PagerDuty
    pagerduty_routing_key: str = ""

    # Alert thresholds
    alert_cpu_warn: int = 70
    alert_cpu_crit: int = 90
    alert_mem_warn: int = 80
    alert_mem_crit: int = 95
    alert_disk_warn: int = 80
    alert_disk_crit: int = 90
    alert_interface_error_rate: float = 0.01   # 1% error rate triggers warn
    alert_suppress_minutes: int = 15            # suppress repeat alerts

    # ── Discovery ──────────────────────────────────────────────────────────────
    discovery_subnets: List[str] = ["10.0.0.0/24", "10.0.1.0/24", "10.0.10.0/24"]
    discovery_interval_hours: int = 6

    class Config:
        env_file = ".env"
        env_file_encoding = "utf-8"
        case_sensitive = False


settings = Settings()
