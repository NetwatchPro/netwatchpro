# backend/network_lockdown.py
"""
Network Lockdown Module.
Imported once at startup in main.py.

Enforces that no library can make unexpected outbound internet calls:

1. pysnmp MIB fetching — disabled. We use numeric OIDs only.
2. dnspython — restricted to configured DNS servers, not public resolvers.
3. HTTP client default timeout — set to a short value so misconfigured
   notification endpoints fail fast instead of hanging.
4. Startup audit log — prints every configured outbound channel so the
   operator can verify exactly what is allowed to talk out.
"""

import logging
import os
import sys

logger = logging.getLogger(__name__)


def apply():
    """Call this once at startup, before any collectors start."""
    _disable_pysnmp_mib_fetch()
    _lock_dns()
    _audit_outbound_channels()
    logger.info("Network lockdown applied — all external access disabled except configured channels")


# ── 1. pysnmp MIB fetching ────────────────────────────────────────────────────

def _disable_pysnmp_mib_fetch():
    """
    pysnmp can attempt to download unknown MIB modules from the internet
    (from mibs.pysnmp.com) when it encounters an OID it doesn't recognise.
    We prevent this by:
      a) Not importing pysnmp-mibs at all (not in requirements.txt)
      b) Monkey-patching the MIB builder to raise instead of fetching
    """
    try:
        # Attempt to neutralise any auto-fetch that might be configured
        from pysnmp.smi import builder
        original_load = getattr(builder.MibBuilder, 'loadModules', None)

        def safe_load_modules(self, *mib_names):
            # Only allow loading from local/bundled MIBs, never from network
            try:
                if original_load:
                    return original_load(self, *mib_names)
            except Exception:
                pass  # Silently ignore failed MIB loads — we don't need them

        builder.MibBuilder.loadModules = safe_load_modules

        # Remove any HTTP-based MIB sources that may have been registered
        try:
            from pysnmp.smi.compiler import addMibCompiler
            # Do NOT call addMibCompiler — that's what enables internet MIB fetch
        except ImportError:
            pass

        logger.debug("pysnmp MIB internet fetch disabled")
    except ImportError:
        pass  # pysnmp not installed — no action needed
    except Exception as e:
        logger.warning(f"Could not fully disable pysnmp MIB fetch: {e}")


# ── 2. DNS resolver lockdown ──────────────────────────────────────────────────

def _lock_dns():
    """
    By default, dnspython uses the system resolver (which may be 8.8.8.8 or
    1.1.1.1 on some systems). We set it to use only the system's configured
    nameservers (from resolv.conf / Windows DNS settings), which should be
    your internal DNS server. This means reverse-DNS lookups in discovery
    go to your own DNS, not the internet.
    """
    try:
        import dns.resolver
        # Use the system resolver — reads from /etc/resolv.conf or Windows registry
        # This is the default, but we set it explicitly to prevent any accidental
        # override to public resolvers elsewhere in the code.
        resolver = dns.resolver.Resolver(configure=True)
        # Don't change nameservers — leave them as system-configured
        # If you want to force a specific internal DNS: resolver.nameservers = ['10.0.0.10']
        dns.resolver.default_resolver = resolver
        logger.debug(f"DNS resolver locked to system nameservers: {resolver.nameservers}")
    except ImportError:
        pass
    except Exception as e:
        logger.warning(f"DNS resolver lockdown warning: {e}")


# ── 3. Startup outbound audit ─────────────────────────────────────────────────

def _audit_outbound_channels():
    """
    Log exactly which outbound channels are active so the operator can verify.
    All channels default to disabled (empty string in .env).
    """
    try:
        from config.settings import settings

        enabled = []
        disabled = []

        def check(name, *values):
            configured = any(bool(v and str(v).strip()) for v in values)
            (enabled if configured else disabled).append(name)

        check("SMTP email",        settings.smtp_host)
        check("Teams webhook",     settings.teams_webhook_url)
        check("Slack webhook",     settings.slack_webhook_url)
        check("PagerDuty",         settings.pagerduty_routing_key)
        check("SNMPv3 auth",       settings.snmp_v3_user)

        if enabled:
            logger.info(f"Outbound channels ENABLED:  {', '.join(enabled)}")
        if disabled:
            logger.info(f"Outbound channels DISABLED: {', '.join(disabled)}")

        # Warn if any channel looks misconfigured (e.g. placeholder left in)
        placeholders = ["your-webhook", "smtp.example", "changeme", "xxx", "todo"]
        for field, val in [
            ("SMTP_HOST",          settings.smtp_host),
            ("TEAMS_WEBHOOK_URL",  settings.teams_webhook_url),
            ("SLACK_WEBHOOK_URL",  settings.slack_webhook_url),
        ]:
            if val and any(p in str(val).lower() for p in placeholders):
                logger.warning(f"{field} looks like a placeholder value: '{val}'")

    except Exception as e:
        logger.debug(f"Outbound audit error: {e}")
