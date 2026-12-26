#!/bin/sh
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "ยังไม่ได้ติดตั้ง Node.js กำลังเปิดหน้าดาวน์โหลด"
  open https://nodejs.org/en/download
  exit 1
fi
node server.js --open
