#!/bin/sh
# Beat Architekt (Phase 44): Kubo-Konfiguration, laeuft bei jedem Containerstart vor dem Daemon
# (Kubo-Image: Skripte in /container-init.d). Erzwingt bei jedem Start dieselben sicheren Werte.
set -eu

secret_file=${KUBO_API_SECRET_FILE:-/run/secrets/kubo_api_secret}
if [ ! -s "$secret_file" ]; then echo "kubo-init: $secret_file fehlt oder ist leer" >&2; exit 1; fi
secret=$(tr -d '\r\n' < "$secret_file")
case "$secret" in
  *[!A-Za-z0-9_-]*) echo "kubo-init: kubo_api_secret darf nur A-Z, a-z, 0-9, _ und - enthalten" >&2; exit 1 ;;
esac
if [ "${#secret}" -lt 32 ]; then echo "kubo-init: kubo_api_secret braucht mindestens 32 Zeichen" >&2; exit 1; fi

# RPC-API und Gateway lauschen im Container; erreichbar nur im internen Docker-Netz (keine "ports" in Compose)
ipfs config Addresses.API /ip4/0.0.0.0/tcp/5001
ipfs config Addresses.Gateway /ip4/0.0.0.0/tcp/8080
# Zweite Schicht: die API verlangt zusaetzlich ein Bearer-Token und gibt nur die Pfade frei, die der Proxy braucht
ipfs config --json API.Authorizations "{\"delivery-proxy\":{\"AuthSecret\":\"bearer:$secret\",\"AllowedPaths\":[\"/api/v0/add\",\"/api/v0/pin/ls\"]}}"
# Gateway liefert nur, was dieser Knoten selbst hat (kein offenes Gateway fuer fremde Inhalte), keine DNSLink-Aufloesung
ipfs config --json Gateway.NoFetch true
ipfs config --json Gateway.NoDNSLink true
ipfs config --json Gateway.PublicGateways '{"localhost": null}'

# Privater Knoten: kein Swarm, kein DHT, keine Bootstrap-Peers, kein UPnP
if [ "${IPFS_SWARM:-off}" != "on" ]; then
  ipfs config --json Addresses.Swarm '[]'
  ipfs config --json Bootstrap '[]'
  ipfs config Routing.Type none
  ipfs config --json Swarm.DisableNatPortMap true
fi
echo "kubo-init: Konfiguration gesetzt (Swarm: ${IPFS_SWARM:-off})"
