#!/usr/bin/env bash
# Prepares a fresh Ubuntu server and starts the public DROP. Run it from the DROP folder: sudo bash scripts/server-setup.sh
set -euo pipefail
cd "$(dirname "$0")/.."
[ "$(id -u)" = 0 ] || { echo "Run this with sudo."; exit 1; }
grep -q '^DROP_DOMAIN=.' .env 2>/dev/null || { echo "Put DROP_DOMAIN=your.domain in .env first."; exit 1; }

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y docker.io docker-compose-v2 iptables-persistent
systemctl enable --now docker

# Runs the rule only if it is not there yet.
rule() { local chain=$1; shift; iptables -C "$chain" "$@" 2>/dev/null || iptables -I "$chain" "$@"; }
# Oracle's Ubuntu image refuses everything except SSH.
rule INPUT -p tcp -m multiport --dports 80,443 -j ACCEPT
# Rules in Docker's chain disappear with a reboot, so a small service puts them back.
cat > /etc/systemd/system/drop-firewall.service <<'UNIT'
[Unit]
Description=Keep containers away from the cloud provider's metadata service
After=docker.service
Requires=docker.service
PartOf=docker.service
[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/bin/sh -c 'iptables -C DOCKER-USER -d 169.254.169.254 -p tcp --dport 80 -j REJECT 2>/dev/null || iptables -I DOCKER-USER -d 169.254.169.254 -p tcp --dport 80 -j REJECT'
[Install]
WantedBy=docker.service
UNIT
systemctl daemon-reload
systemctl enable drop-firewall.service
systemctl restart drop-firewall.service
iptables-save | grep -v -i docker > /etc/iptables/rules.v4

docker compose -f compose.public.yaml up -d --build
docker compose -f compose.public.yaml ps
