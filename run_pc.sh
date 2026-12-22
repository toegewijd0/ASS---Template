#!/usr/bin/env bash
set -e
if ! command -v node >/dev/null 2>&1; then
  echo "[ERROR] Node.js 20+ is required. Download from https://nodejs.org"
  exit 1
fi
if [ ! -d "node_modules" ]; then
  npm install
fi
echo "Starting ASS EQ Studio at http://localhost:3000 ..."
npm run dev
