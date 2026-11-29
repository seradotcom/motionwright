#!/usr/bin/env bash
set -euo pipefail
# Regional EC2 mirrors stalled the original prerequisite download.
# Change only that URI; suites, components and signed keyrings stay intact.
for apt_source in /etc/apt/sources.list.d/ubuntu.sources /etc/apt/apt-mirrors.txt; do
  if test -f "$apt_source"; then
    sudo sed -i -E 's@https?://[a-z0-9-]+\.ec2\.archive\.ubuntu\.com/ubuntu/?@https://archive.ubuntu.com/ubuntu/@g' "$apt_source"
  fi
done
apt_network=(-o Acquire::Retries=1 -o Acquire::http::Timeout=15 -o Acquire::https::Timeout=15)
# Stop before installing if APT could only use stale index files.
timeout --signal=TERM --kill-after=15s 180s sudo apt-get "${apt_network[@]}" --error-on=any update
timeout --signal=TERM --kill-after=15s 480s sudo apt-get "${apt_network[@]}" install -y "$@"
