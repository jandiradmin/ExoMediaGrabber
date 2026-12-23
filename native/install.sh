#!/bin/bash
# Регистрирует посредника yt-dlp (native messaging host) для ExoMediaGrabber
# во всех найденных Chromium-браузерах. Можно передать ID расширения аргументом.
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
NAME=com.mediagrabber.ytdlp
EXT_DIR="$(dirname "$DIR")"
# ID распакованного расширения считается из пути к его папке
DEFAULT_ID=$(printf '%s' "$EXT_DIR" | shasum -a 256 | head -c 32 | tr '0-9a-f' 'a-p')
ID="${1:-$DEFAULT_ID}"

if [ -x /opt/homebrew/bin/python3 ]; then PY=/opt/homebrew/bin/python3; else PY=$(command -v python3); fi
cat > "$DIR/run-host.sh" <<SH
#!/bin/bash
exec "$PY" "$DIR/ytdlp_host.py"
SH
chmod +x "$DIR/run-host.sh"

MANIFEST=$(cat <<JSON
{
  "name": "$NAME",
  "description": "ExoMediaGrabber: yt-dlp",
  "path": "$DIR/run-host.sh",
  "type": "stdio",
  "allowed_origins": ["chrome-extension://$ID/"]
}
JSON
)

AS="$HOME/Library/Application Support"
n=0
for b in "Vivaldi" "Google/Chrome" "Chromium" "BraveSoftware/Brave-Browser" "Microsoft Edge" "Arc/User Data"; do
  if [ -d "$AS/$b" ]; then
    mkdir -p "$AS/$b/NativeMessagingHosts"
    printf '%s\n' "$MANIFEST" > "$AS/$b/NativeMessagingHosts/$NAME.json"
    echo "✓ $b"
    n=$((n+1))
  fi
done
echo "Установлено в браузеров: $n. ID расширения: $ID"
if ! command -v yt-dlp >/dev/null && [ ! -x /opt/homebrew/bin/yt-dlp ]; then echo "⚠ yt-dlp не найден: brew install yt-dlp"; fi
