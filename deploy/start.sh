#!/bin/sh
# Container entrypoint. Starts as root only to give the bun user the mounted backups volume
# (a fresh named volume is owned by root), then runs the server as bun.
set -e
if [ -n "$BACKUP_DIR" ]; then
  mkdir -p "$BACKUP_DIR"
  chown bun:bun "$BACKUP_DIR"
fi
exec setpriv --reuid=bun --regid=bun --init-groups "$@"
