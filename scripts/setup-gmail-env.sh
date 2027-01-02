#!/usr/bin/env bash
# ClientDesk Gmail env setup — run INSIDE the Sprite terminal only.
# Values are typed/pasted by Ho himself, hidden (read -s), never echoed,
# never sent to chat. Writes ./.env with chmod 600 (.env is gitignored).
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
echo "ClientDesk Gmail setup (values screen par nazar nahi ayengi)"
read -r -p "OWNER_EMAIL (inbox wali Gmail): " OWNER_EMAIL
read -r -s -p "GMAIL_CLIENT_ID paste karo: " GMAIL_CLIENT_ID; echo
read -r -s -p "GMAIL_CLIENT_SECRET paste karo: " GMAIL_CLIENT_SECRET; echo
read -r -s -p "GMAIL_REFRESH_TOKEN paste karo: " GMAIL_REFRESH_TOKEN; echo
for v in OWNER_EMAIL GMAIL_CLIENT_ID GMAIL_CLIENT_SECRET GMAIL_REFRESH_TOKEN; do
  if [ -z "${!v}" ]; then echo "ERROR: $v khaali hai, kuch save nahi hua."; exit 1; fi
done
tmp="$(mktemp .env.tmp.XXXXXX)"
{
  echo "CONNECTOR_MODE=gmail"
  echo "OWNER_EMAIL=$OWNER_EMAIL"
  echo "GMAIL_CLIENT_ID=$GMAIL_CLIENT_ID"
  echo "GMAIL_CLIENT_SECRET=$GMAIL_CLIENT_SECRET"
  echo "GMAIL_REFRESH_TOKEN=$GMAIL_REFRESH_TOKEN"
} > "$tmp"
chmod 600 "$tmp"
mv "$tmp" .env
unset GMAIL_CLIENT_ID GMAIL_CLIENT_SECRET GMAIL_REFRESH_TOKEN
echo "OK: .env save ho gaya (chmod 600). Ab service restart karo:"
echo "  sprite-env services restart clientdesk"
echo "Phir /health aur settings mein connectorMode=gmail check hoga."
