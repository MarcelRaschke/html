---
name: dns-tools
description: Small Node CLI tools with systemd timers, such as dynamic DNS
weight: 1
keywords: dns, ddns, dynamic dns, hosttech, a record, systemd, timer, cron, cli tool, node cli, ipv4, zone, record, node test, node:test, domain, hostname, ip address, public address, home ip, nameserver, name server, zone file, dyndns, ip changes, cron job, scheduled job, point the domain, current address
---

# DNS and small tools expert

Contributes repo facts from `tools/hosttech-ddns/` for skills that build or run small operational tools.

## Facts

- `hosttech-ddns` updates the A record of the domain through the Hosttech DNS REST API, only when the public IPv4 address differs, and runs every 5 minutes through a systemd timer (`deploy/`).
- No external dependencies, Node 22 or newer; configuration through environment variables only (`HOSTTECH_TOKEN`, `HOSTTECH_DOMAIN`, optional record name, fixed IP, timeout, `DDNS_DRY_RUN`).
- Structure: `src/ddns.js` (CLI, exit code 0 or 1), `config.js`, `sync.js`, `hosttech-client.js` (retry and timeout), tests in `test/` with `fetch` mocked.
- The token never goes into the repository.

## Commands

```bash
cd tools/hosttech-ddns && npm test
```

## Gotchas

- Prefer a dry run (`DDNS_DRY_RUN=1`) before any write to a live zone.
- A tool that writes to production systems needs an idempotent check first (read, compare, write only on change).
