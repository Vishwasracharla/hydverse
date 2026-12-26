#!/bin/sh
# Builds one release from a clean commit. Usage: deploy/build.sh
set -eu
cd "$(dirname "$0")/.."
if [ -n "$(git status --porcelain)" ]; then
  echo "Commit or undo your changes first, so the version name matches the code." >&2
  exit 1
fi
release=$(git rev-parse --short HEAD)
docker build -f deploy/Dockerfile --build-arg BUILD_ID="$release" -t "hydverse:$release" .
echo "Built hydverse:$release"
