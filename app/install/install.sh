#!/bin/sh
# Install or update Throughline on macOS or Linux (single-file binary, no Python or Node needed):
#   curl -fsSL https://raw.githubusercontent.com/keweijun/throughline/stable/install.sh | sh
# Pass setup options after `--`, for example:
#   curl -fsSL https://raw.githubusercontent.com/keweijun/throughline/stable/install.sh | sh -s -- --language zh-CN
#   curl -fsSL https://raw.githubusercontent.com/keweijun/throughline/stable/install.sh | sh -s -- --no-open
#
# Environment overrides:
#   THROUGHLINE_DOWNLOAD_URL  base URL holding throughline-<os>-<arch> and SHA256SUMS
#   THROUGHLINE_INSTALL_DIR   folder to install into (default: ${XDG_BIN_HOME:-$HOME/.local/bin})
#   THROUGHLINE_LANGUAGE      welcome guide language (en or zh-CN) if --language is not passed
#
# Courses are never touched. Codex is checked for, not installed.
set -eu

DEFAULT_URL='https://github.com/keweijun/throughline/releases/latest/download'

detect_os() {
  case "$(uname -s)" in
    Linux)  echo linux ;;
    Darwin) echo darwin ;;
    *)      echo "Unsupported operating system: $(uname -s)" >&2; exit 1 ;;
  esac
}

detect_arch() {
  case "$(uname -m)" in
    x86_64|amd64)  echo x64 ;;
    aarch64|arm64) echo arm64 ;;
    *)             echo "Unsupported CPU architecture: $(uname -m)" >&2; exit 1 ;;
  esac
}

fetch() {
  url="$1"
  dest="$2"
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL "$url" -o "$dest"
  elif command -v wget >/dev/null 2>&1; then
    wget -qO "$dest" "$url"
  else
    echo 'Throughline needs curl or wget to download the installer files.' >&2
    exit 1
  fi
}

sha256_file() {
  file="$1"
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$file" | awk '{print tolower($1)}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$file" | awk '{print tolower($1)}'
  elif command -v openssl >/dev/null 2>&1; then
    openssl dgst -sha256 "$file" | awk '{print tolower($NF)}'
  else
    echo 'No SHA-256 tool found (checked sha256sum, shasum, openssl).' >&2
    exit 1
  fi
}

expected_sha256() {
  sums_file="$1"
  asset_name="$2"
  awk -v target="$asset_name" '
    {
      sub(/\r$/, "")
      # Format: "<hex>  <filename>" (or "*<filename>" in binary mode)
      name = $2
      sub(/^\*/, "", name)
      if (name == target) {
        print tolower($1)
        found = 1
        exit 0
      }
    }
    END { if (!found) exit 1 }
  ' "$sums_file"
}

main() {
  os="$(detect_os)"
  arch="$(detect_arch)"
  asset="throughline-${os}-${arch}"
  base_url="${THROUGHLINE_DOWNLOAD_URL:-$DEFAULT_URL}"
  base_url="${base_url%/}"
  bin="${THROUGHLINE_INSTALL_DIR:-${XDG_BIN_HOME:-$HOME/.local/bin}}"

  # 1. Stop a running Throughline before replacing the binary.
  if [ -x "$bin/throughline" ]; then
    "$bin/throughline" stop >/dev/null 2>&1 || true
  elif command -v throughline >/dev/null 2>&1; then
    throughline stop >/dev/null 2>&1 || true
  elif command -v guided-learning >/dev/null 2>&1; then
    guided-learning stop >/dev/null 2>&1 || true
  fi

  # 2. Download the executable and SHA256SUMS into a temporary folder.
  tmp="$(mktemp -d "${TMPDIR:-/tmp}/throughline-install.XXXXXX")"
  staged=""
  trap 'rm -rf "$tmp" ${staged:+"$staged"}' EXIT HUP INT TERM

  echo "Downloading ${asset}..."
  fetch "${base_url}/SHA256SUMS" "${tmp}/SHA256SUMS"
  fetch "${base_url}/${asset}" "${tmp}/${asset}"

  # 3. Verify the SHA-256 checksum before placing the binary.
  expected="$(expected_sha256 "${tmp}/SHA256SUMS" "${asset}")" || {
    echo "SHA256SUMS does not contain an entry for ${asset}." >&2
    exit 1
  }
  actual="$(sha256_file "${tmp}/${asset}")"
  if [ "$actual" != "$expected" ]; then
    echo "Checksum mismatch for ${asset}:" >&2
    echo "  expected: ${expected}" >&2
    echo "  actual:   ${actual}" >&2
    exit 1
  fi

  # 4. Install atomically into $bin/throughline (staging inside $bin avoids ETXTBSY and cross-device rename issues).
  mkdir -p "$bin"
  staged="${bin}/.throughline.tmp.$$"
  cp "${tmp}/${asset}" "$staged"
  chmod 0755 "$staged"
  mv -f "$staged" "${bin}/throughline"
  # The command's name before 0.66, kept through 1.x (docs/stability.md); the program knows which name ran it.
  ln -sf throughline "${bin}/guided-learning"
  rm -f "${bin}/throughline.old" 2>/dev/null || true

  # 5. Run setup, forwarding all arguments (and THROUGHLINE_LANGUAGE when --language was not passed).
  has_language=no
  for arg in "$@"; do
    case "$arg" in
      --language|--language=*) has_language=yes ;;
    esac
  done
  if [ "$has_language" = no ] && [ "${THROUGHLINE_LANGUAGE:-}" = zh-CN ]; then
    "${bin}/throughline" setup --language zh-CN "$@"
  else
    "${bin}/throughline" setup "$@"
  fi

  if ! command -v codex >/dev/null 2>&1 && [ ! -d /Applications/Codex.app ] && [ ! -d "$HOME/Applications/Codex.app" ]; then
    echo
    echo 'Throughline needs Codex to teach, and Codex was not found.'
    echo 'Install Codex (the desktop app or the CLI: https://learn.chatgpt.com/docs/codex/cli), sign in, then open Throughline again.'
  fi
  case ":$PATH:" in
    *":${bin}:"*) ;;
    *)
      echo
      echo "Add ${bin} to your PATH to use the throughline command, or run ${bin}/throughline now."
      ;;
  esac
}

main "$@"  # run only once the whole script has arrived through the pipe
