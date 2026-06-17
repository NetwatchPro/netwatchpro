# backend/database.py — updated with encrypted credentials + backup fields
"""
SQLAlchemy async models.
Credential fields (snmp_community, wmi_password, backup_password) are
stored encrypted using backend.crypto. Plain-text legacy values are
handled transparently by the encrypt/decrypt functions.
"""

from datetime import datetime
from sqlalchemy import (
    Column, Integer, String, Float, Boolean, DateTime,
    ForeignKey, Text, Index, BigInteger, JSON
)
from sqlalchemy.ext.asyncio import create_async_engine, AsyncSession, async_sessionmaker
from sqlalchemy.orm import DeclarativeBase, relationship
from sqlalchemy.sql import func
import sys, os
sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))
from config.settings import settings

engine = create_async_engine(
    settings.database_url,
    echo=settings.debug,
    pool_pre_ping=True,
    connect_args={"check_same_thread": False} if "sqlite" in settings.database_url else {},
)

AsyncSessionLocal = async_sessionmaker(
    engine, class_=AsyncSession, expire_on_commit=False)

async def get_db():
    async with AsyncSessionLocal() as session:
        try:
            yield session
            await session.commit()
        except Exception:
            await session.rollback()
            raise

class Base(DeclarativeBase):
    pass


class Device(Base):
    __tablename__ = "devices"

    id           = Column(Integer, primary_key=True, index=True)
    hostname     = Column(String(255), nullable=False, index=True)
    ip_address   = Column(String(45), nullable=False, unique=True, index=True)
    mac_address  = Column(String(17))
    device_type  = Column(String(50))
    vendor       = Column(String(100))
    model        = Column(String(100))
    os_version   = Column(String(200))
    serial       = Column(String(100))
    location     = Column(String(200))
    description  = Column(Text)

    # SNMP — community string stored encrypted
    snmp_community   = Column(String(500))   # encrypted
    snmp_version     = Column(Integer, default=2)
    monitor_interval = Column(Integer, default=60)

    # WMI — credentials stored encrypted
    wmi_enabled      = Column(Boolean, default=False)
    wmi_username     = Column(String(200))
    wmi_password     = Column(String(500))   # encrypted

    # Config backup credentials — stored encrypted
    backup_username  = Column(String(200))
    backup_password  = Column(String(500))   # encrypted
    backup_method    = Column(String(20), default="auto")  # auto, aoscx, ssh
    ssh_port         = Column(Integer, default=22)
    backup_enabled   = Column(Boolean, default=False)
    last_backup_at   = Column(DateTime)
    last_backup_changed = Column(Boolean)

    # State
    status       = Column(String(20), default="unknown")
    last_seen    = Column(DateTime, default=func.now())
    uptime_secs  = Column(BigInteger)
    created_at   = Column(DateTime, default=func.now())
    updated_at   = Column(DateTime, default=func.now(), onupdate=func.now())

    interfaces    = relationship("Interface",    back_populates="device", cascade="all, delete-orphan")
    metrics       = relationship("DeviceMetric", back_populates="device", cascade="all, delete-orphan")
    lldp_local    = relationship("LLDPNeighbor", foreign_keys="LLDPNeighbor.local_device_id",
                                  back_populates="local_device", cascade="all, delete-orphan")
    alerts        = relationship("Alert",        back_populates="device", cascade="all, delete-orphan")
    wmi_snapshots = relationship("WMISnapshot",  back_populates="device", cascade="all, delete-orphan")


class Interface(Base):
    __tablename__ = "interfaces"
    id              = Column(Integer, primary_key=True, index=True)
    device_id       = Column(Integer, ForeignKey("devices.id", ondelete="CASCADE"), index=True)
    if_index        = Column(Integer)
    if_name         = Column(String(100))
    if_descr        = Column(String(255))
    if_alias        = Column(String(255))
    if_type         = Column(String(50))
    if_speed_mbps   = Column(Integer)
    if_duplex       = Column(String(20))
    if_vlan         = Column(Integer)
    if_mtu          = Column(Integer)
    mac_address     = Column(String(17))
    admin_status    = Column(String(10))
    oper_status     = Column(String(10))
    last_changed    = Column(DateTime)
    in_octets       = Column(BigInteger, default=0)
    out_octets      = Column(BigInteger, default=0)
    in_errors       = Column(BigInteger, default=0)
    out_errors      = Column(BigInteger, default=0)
    in_discards     = Column(BigInteger, default=0)
    out_discards    = Column(BigInteger, default=0)
    in_ucast_pkts   = Column(BigInteger, default=0)
    out_ucast_pkts  = Column(BigInteger, default=0)
    in_rate_mbps    = Column(Float, default=0.0)
    out_rate_mbps   = Column(Float, default=0.0)
    updated_at      = Column(DateTime, default=func.now(), onupdate=func.now())
    device          = relationship("Device", back_populates="interfaces")
    traffic_history = relationship("InterfaceTraffic", back_populates="interface",
                                    cascade="all, delete-orphan")
    __table_args__ = (Index("ix_iface_device_index", "device_id", "if_index"),)


class InterfaceTraffic(Base):
    __tablename__ = "interface_traffic"
    id           = Column(Integer, primary_key=True)
    interface_id = Column(Integer, ForeignKey("interfaces.id", ondelete="CASCADE"), index=True)
    ts           = Column(DateTime, default=func.now(), index=True)
    in_mbps      = Column(Float)
    out_mbps     = Column(Float)
    in_errors    = Column(BigInteger)
    out_errors   = Column(BigInteger)
    interface    = relationship("Interface", back_populates="traffic_history")
    __table_args__ = (Index("ix_traffic_iface_ts", "interface_id", "ts"),)


class DeviceMetric(Base):
    __tablename__ = "device_metrics"
    id        = Column(Integer, primary_key=True)
    device_id = Column(Integer, ForeignKey("devices.id", ondelete="CASCADE"), index=True)
    ts        = Column(DateTime, default=func.now(), index=True)
    metric    = Column(String(50))
    value     = Column(Float)
    unit      = Column(String(20))
    device    = relationship("Device", back_populates="metrics")
    __table_args__ = (
        Index("ix_metric_device_ts", "device_id", "ts"),
        Index("ix_metric_device_metric", "device_id", "metric"),
    )


class LLDPNeighbor(Base):
    __tablename__ = "lldp_neighbors"
    id                  = Column(Integer, primary_key=True)
    local_device_id     = Column(Integer, ForeignKey("devices.id", ondelete="CASCADE"), index=True)
    local_port_id       = Column(String(100))
    local_port_descr    = Column(String(255))
    remote_chassis_id   = Column(String(50))
    remote_chassis_type = Column(String(50))
    remote_port_id      = Column(String(100))
    remote_port_descr   = Column(String(255))
    remote_sys_name     = Column(String(255))
    remote_sys_descr    = Column(Text)
    remote_mgmt_ip      = Column(String(45))
    remote_capabilities = Column(String(200))
    remote_device_id    = Column(Integer, ForeignKey("devices.id"), nullable=True)
    first_seen          = Column(DateTime, default=func.now())
    last_seen           = Column(DateTime, default=func.now())
    is_authorized       = Column(Boolean, default=True)
    local_device  = relationship("Device", foreign_keys=[local_device_id],
                                  back_populates="lldp_local")
    remote_device = relationship("Device", foreign_keys=[remote_device_id])
    __table_args__ = (Index("ix_lldp_local_remote", "local_device_id", "remote_chassis_id"),)


class SyslogEntry(Base):
    __tablename__ = "syslog_entries"
    id          = Column(Integer, primary_key=True)
    ts          = Column(DateTime, default=func.now(), index=True)
    received_at = Column(DateTime, default=func.now())
    source_ip   = Column(String(45), index=True)
    device_id   = Column(Integer, ForeignKey("devices.id", ondelete="SET NULL"), nullable=True, index=True)
    facility    = Column(Integer)
    severity    = Column(Integer, index=True)
    hostname    = Column(String(255))
    app_name    = Column(String(100))
    proc_id     = Column(String(50))
    msg_id      = Column(String(50))
    message     = Column(Text, index=True)
    raw         = Column(Text)
    __table_args__ = (
        Index("ix_syslog_ts_sev",    "ts", "severity"),
        Index("ix_syslog_device_ts", "device_id", "ts"),
    )


class SFlowSample(Base):
    __tablename__ = "sflow_samples"
    id          = Column(Integer, primary_key=True)
    ts          = Column(DateTime, default=func.now(), index=True)
    agent_ip    = Column(String(45))
    src_ip      = Column(String(45), index=True)
    dst_ip      = Column(String(45))
    src_port    = Column(Integer)
    dst_port    = Column(Integer)
    protocol    = Column(Integer)
    bytes       = Column(BigInteger)
    packets     = Column(BigInteger)
    sample_rate = Column(Integer)
    __table_args__ = (Index("ix_sflow_ts_src", "ts", "src_ip"),)


class SFlowTopTalker(Base):
    __tablename__ = "sflow_top_talkers"
    id            = Column(Integer, primary_key=True)
    window_start  = Column(DateTime, index=True)
    window_end    = Column(DateTime)
    src_ip        = Column(String(45))
    protocol      = Column(Integer)
    dst_port      = Column(Integer)
    bytes_total   = Column(BigInteger)
    packets_total = Column(BigInteger)
    flow_count    = Column(Integer)


class WMISnapshot(Base):
    __tablename__ = "wmi_snapshots"
    id           = Column(Integer, primary_key=True)
    device_id    = Column(Integer, ForeignKey("devices.id", ondelete="CASCADE"), index=True)
    ts           = Column(DateTime, default=func.now(), index=True)
    os_name      = Column(String(200))
    os_version   = Column(String(100))
    os_build     = Column(String(50))
    last_boot    = Column(DateTime)
    install_date = Column(DateTime)
    cpu_name     = Column(String(200))
    cpu_cores    = Column(Integer)
    cpu_threads  = Column(Integer)
    cpu_pct      = Column(Float)
    cpu_queue    = Column(Integer)
    mem_total_mb = Column(Integer)
    mem_free_mb  = Column(Integer)
    mem_pct      = Column(Float)
    page_file_mb = Column(Integer)
    disks        = Column(JSON)
    services     = Column(JSON)
    processes    = Column(JSON)
    event_log    = Column(JSON)
    network_adapters = Column(JSON)
    shares       = Column(JSON)
    installed_updates = Column(JSON)
    pending_reboot = Column(Boolean)
    device       = relationship("Device", back_populates="wmi_snapshots")
    __table_args__ = (Index("ix_wmi_device_ts", "device_id", "ts"),)


class Alert(Base):
    __tablename__ = "alerts"
    id           = Column(Integer, primary_key=True, index=True)
    device_id    = Column(Integer, ForeignKey("devices.id", ondelete="CASCADE"), nullable=True, index=True)
    ts           = Column(DateTime, default=func.now(), index=True)
    resolved_at  = Column(DateTime, nullable=True)
    severity     = Column(String(10), index=True)
    category     = Column(String(50))
    title        = Column(String(255))
    message      = Column(Text)
    source       = Column(String(100))
    metric       = Column(String(100))
    metric_value = Column(Float)
    threshold    = Column(Float)
    state        = Column(String(20), default="open")
    ack_by       = Column(String(100))
    ack_at       = Column(DateTime)
    notified     = Column(Boolean, default=False)
    device       = relationship("Device", back_populates="alerts")
    __table_args__ = (
        Index("ix_alert_state_sev",  "state", "severity"),
        Index("ix_alert_device_ts",  "device_id", "ts"),
    )


class PortStat(Base):
    """Time-series counter snapshot per port per poll."""
    __tablename__ = "port_stats"
    id        = Column(Integer, primary_key=True, index=True)
    device_id = Column(Integer, index=True, nullable=False)
    port_name = Column(String(64), index=True, nullable=False)
    ts        = Column(Float, nullable=False, index=True)
    rx_bytes  = Column(Integer, default=0)
    tx_bytes  = Column(Integer, default=0)
    rx_errors = Column(Integer, default=0)
    tx_errors = Column(Integer, default=0)
    rx_drops  = Column(Integer, default=0)
    tx_drops  = Column(Integer, default=0)



class AlertRule(Base):
    __tablename__ = "alert_rules"
    id               = Column(Integer, primary_key=True)
    name             = Column(String(200), nullable=False)
    enabled          = Column(Boolean, default=True)
    category         = Column(String(50))
    metric           = Column(String(100))
    operator         = Column(String(10))
    threshold        = Column(Float)
    threshold_str    = Column(String(200))
    severity         = Column(String(10))
    device_filter    = Column(String(255))
    suppress_minutes = Column(Integer, default=15)
    notify_email     = Column(Boolean, default=True)
    notify_teams     = Column(Boolean, default=False)
    notify_slack     = Column(Boolean, default=False)
    notify_pagerduty = Column(Boolean, default=False)
    created_at       = Column(DateTime, default=func.now())


# ── Init ──────────────────────────────────────────────────────────────────────

def _migrate_port_stats(conn):
    import sqlalchemy as _sa
    try:
        if "port_stats" not in _sa.inspect(conn).get_table_names():
            conn.execute(_sa.text(
                "CREATE TABLE port_stats (id INTEGER PRIMARY KEY AUTOINCREMENT,"
                " device_id INTEGER NOT NULL, port_name VARCHAR(64) NOT NULL,"
                " ts FLOAT NOT NULL, rx_bytes INTEGER DEFAULT 0,"
                " tx_bytes INTEGER DEFAULT 0, rx_errors INTEGER DEFAULT 0,"
                " tx_errors INTEGER DEFAULT 0, rx_drops INTEGER DEFAULT 0,"
                " tx_drops INTEGER DEFAULT 0)"
            ))
            conn.execute(_sa.text("CREATE INDEX ix_ps_dev ON port_stats(device_id)"))
            conn.execute(_sa.text("CREATE INDEX ix_ps_ts ON port_stats(ts)"))
        # Composite index for the hot query (device + port + time range).
        # IF NOT EXISTS so it also gets added to existing installs.
        conn.execute(_sa.text(
            "CREATE INDEX IF NOT EXISTS ix_ps_dev_port_ts "
            "ON port_stats(device_id, port_name, ts)"))
    except Exception as e:
        import logging; logging.getLogger(__name__).warning(f"port_stats migration: {e}")


async def init_db():
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        await conn.run_sync(_migrate_port_stats)
    async with AsyncSessionLocal() as session:
        from sqlalchemy import select
        result = await session.execute(select(AlertRule).limit(1))
        if result.scalar() is None:
            await _seed_default_rules(session)
            await session.commit()

async def _seed_default_rules(session):
    defaults = [
        AlertRule(name="CPU Critical",     category="snmp",   metric="cpu_pct",      operator="gt", threshold=90,  severity="critical", device_filter="all"),
        AlertRule(name="CPU Warning",      category="snmp",   metric="cpu_pct",      operator="gt", threshold=70,  severity="warning",  device_filter="all"),
        AlertRule(name="Memory Critical",  category="wmi",    metric="mem_pct",      operator="gt", threshold=95,  severity="critical", device_filter="all"),
        AlertRule(name="Memory Warning",   category="wmi",    metric="mem_pct",      operator="gt", threshold=80,  severity="warning",  device_filter="all"),
        AlertRule(name="Disk Critical",    category="wmi",    metric="disk_pct",     operator="gt", threshold=90,  severity="critical", device_filter="all"),
        AlertRule(name="Disk Warning",     category="wmi",    metric="disk_pct",     operator="gt", threshold=80,  severity="warning",  device_filter="all"),
        AlertRule(name="Interface Down",   category="snmp",   metric="oper_status",  operator="eq", threshold_str="down", severity="critical", device_filter="all"),
        AlertRule(name="Syslog Critical",  category="syslog", metric="severity",     operator="lt", threshold=3,   severity="critical", device_filter="all"),
        AlertRule(name="Service Stopped",  category="wmi",    metric="service_state",operator="eq", threshold_str="Stopped", severity="critical", device_filter="all"),
        AlertRule(name="Rogue LLDP Device",category="lldp",   metric="is_authorized",operator="eq", threshold=0,   severity="warning",  device_filter="all"),
        AlertRule(name="Config Changed",   category="backup", metric="config_changed",operator="eq",threshold=1,   severity="info",     device_filter="all"),
    ]
    session.add_all(defaults)
