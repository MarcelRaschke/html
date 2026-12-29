---
name: hosting-ipfs
description: Self-hosted IPFS delivery, proxies, TLS and secrets
weight: 1
keywords: ipfs, kubo, pinning, pin, gateway, delivery proxy, reverse proxy, tls, certificate, docker compose, docker, secrets, hosting, decentralized, relay, nft gating, cid, port scan, host, hosts, hosted, server, servers, serve, node, nodes, admin interface, cdn, content delivery, file delivery, self hosted, nginx, firewall, port, ports, https, ssl, secret, own node
---

# Hosting and IPFS expert

Contributes repo facts for skills about delivering files through the self-hosted IPFS node in `demos/beat-architekt/deploy/ipfs/`.

## Facts

- The Kubo RPC API (port 5001) is never public. The only way in from outside is the delivery proxy (`delivery-proxy.cjs`) with TLS and authentication; Kubo and its gateway sit in an `internal` Docker network without published ports.
- The proxy refuses to start with an obvious user name (admin, root, ipfs), a password under 16 characters, a token under 24 characters, or plain HTTP on a public address.
- Kubo runs with `API.Authorizations` and a gateway in `NoFetch` mode, so it serves only its own content; swarm, DHT and bootstrap are off by default.
- Secrets live in `secrets/` and `certs/` (created with `umask 077`, mode 0400, owner uid 1000) and never in the repository. The log has no IP addresses, parameters or credentials.
- The same directory holds the AI proxy, the collab relay and a port check (`check-ports.cjs`).

## Commands

```bash
cd demos/beat-architekt/deploy/ipfs && docker compose up -d --wait
node demos/beat-architekt/deploy/ipfs/check-ports.cjs --host <server> --closed 5001,8080 --open 443
```

## Gotchas

- Treat the rules "no public 5001", "non-obvious publish user" and "authenticated reverse proxy" as hard requirements for any new hosting skill.
- Content in the IPFS network stays public while any node serves it; local deletion does not remove it.
- Run the port check from a machine outside the server after every change to the compose file; on the server itself it only shows what the local firewall allows.
