#!/usr/bin/env bash
set -euo pipefail

# Build and/or apply a minimal host sysroot (~36 MB) containing Playwright
# WebKit's missing runtime shared libraries and the WenQuanYi Zen Hei font on
# GitHub ubuntu-24.04, skipping dpkg fsync/triggers, package upgrades, and
# ~150 MB of unused GStreamer codec plugins and extra xfonts.
packages=(
  fonts-wqy-zenhei
  libavif16
  libenchant-2-2
  libepoxy0
  libevent-2.1-7t64
  libflite1
  libgles2
  libgraphene-1.0-0
  libgstreamer-gl1.0-0
  libgstreamer-plugins-bad1.0-0
  libgstreamer-plugins-base1.0-0
  libgstreamer1.0-0
  libgtk-4-1
  libharfbuzz-icu0
  libhyphen0
  libmanette-0.2-0
  libopus0
  libsecret-1-0
  libsoup-3.0-0
  libvpx9
  libwayland-server0
  libwoff1
  libx264-164
)

log_step() {
  echo "[$(date -u +%H:%M:%S.%3N)] webkit-deps: $1"
}

build_sysroot() {
  local sysroot="$1"
  local tmp debs
  tmp="$(mktemp -d)"
  trap 'rm -rf "$tmp"' RETURN
  debs="$tmp/debs"
  mkdir -p "$debs/partial" "$sysroot"

  local apt_update_opts=(
    -o Acquire::Languages=none
    -o Acquire::Retries=3
    -o Acquire::http::Timeout=15
  )
  if [[ -s /etc/apt/sources.list ]] && grep -qE '^[[:space:]]*deb[[:space:]]' /etc/apt/sources.list; then
    apt_update_opts+=(
      -o Dir::Etc::sourcelist=/etc/apt/sources.list
      -o Dir::Etc::sourceparts=-
    )
  fi

  log_step "apt-update start"
  sudo env DEBIAN_FRONTEND=noninteractive apt-get update -qq "${apt_update_opts[@]}"
  log_step "apt-download start"
  sudo env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq \
    --download-only \
    --no-install-recommends \
    --no-upgrade \
    -o Acquire::Retries=3 \
    -o Acquire::http::Timeout=15 \
    -o "Dir::Cache::archives=$debs" \
    "${packages[@]}"

  log_step "extract start ($(find "$debs" -maxdepth 1 -name '*.deb' | wc -l) debs, $(du -sh "$debs" | cut -f1))"
  find "$debs" -maxdepth 1 -name '*.deb' -print0 \
    | xargs -0 -n 1 -P 4 -I {} dpkg-deb --extract {} "$sysroot"
  rm -rf "$sysroot/usr/share/doc" "$sysroot/usr/share/man" "$sysroot/usr/share/info" "$sysroot/usr/share/locale"
  log_step "build done ($(du -sh "$sysroot" | cut -f1))"
}

apply_sysroot() {
  local sysroot="$1"
  log_step "apply start"
  if [[ -d "$sysroot/usr" ]]; then
    sudo cp -an "$sysroot/usr/." /usr/
  fi
  if [[ -d "$sysroot/lib" ]]; then
    sudo cp -an "$sysroot/lib/." /usr/lib/
  fi
  if [[ -d "$sysroot/etc" ]]; then
    sudo cp -an "$sysroot/etc/." /etc/
  fi
  sudo ldconfig
  if command -v glib-compile-schemas >/dev/null 2>&1 && [[ -d /usr/share/glib-2.0/schemas ]]; then
    sudo glib-compile-schemas /usr/share/glib-2.0/schemas
  fi
  font_match="$(fc-match -f '%{file}' 'WenQuanYi Zen Hei')"
  [[ "$font_match" == /usr/share/fonts/truetype/wqy/wqy-zenhei.ttc ]]
  log_step "apply done"
}

mode="${1:-install}"
case "$mode" in
  build)
    build_sysroot "${2:?Pass target sysroot directory}"
    ;;
  apply)
    apply_sysroot "${2:?Pass source sysroot directory}"
    ;;
  install)
    tmp_sysroot="$(mktemp -d)"
    trap 'rm -rf "$tmp_sysroot"' EXIT
    build_sysroot "$tmp_sysroot"
    apply_sysroot "$tmp_sysroot"
    ;;
  *)
    echo "Usage: $0 [build <dir> | apply <dir> | install]" >&2
    exit 2
    ;;
esac
