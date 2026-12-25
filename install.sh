#!/bin/sh
# Installs bao, or a newer version of it, into ~/.bao:
#
#   curl -fsSL https://raw.githubusercontent.com/klxdev/eider-bao/main/install.sh | sh
#   curl -fsSL https://raw.githubusercontent.com/klxdev/eider-bao/main/install.sh | sh -s -- --version 0.0.1
#
# --version X   that version instead of the newest
# --dir PATH    there instead of ~/.bao (or BAO_INSTALL)
#
# It writes only to that directory. To remove bao, delete it.
set -eu

fail() { echo "install.sh: $*" >&2; exit 1; }

# All of it is in a function, so that a download that breaks off runs nothing.
main() {
  releases=${BAO_RELEASES:-https://github.com/klxdev/eider-bao/releases}
  version= directory=${BAO_INSTALL:-}
  while [ $# -gt 0 ]; do
    case $1 in
      --version) [ $# -ge 2 ] || fail "--version needs a version"; version=${2#v}; shift 2 ;;
      --dir) [ $# -ge 2 ] || fail "--dir needs a path"; directory=$2; shift 2 ;;
      -h|--help) echo "usage: install.sh [--version X] [--dir PATH]"; return ;;
      *) fail "unknown option $1; there are --version X and --dir PATH" ;;
    esac
  done
  [ -n "$directory" ] || directory=${HOME:?is not set, so say where with --dir}/.bao

  [ "$(uname -s)" = Linux ] || fail "bao runs on Linux only for now, not on $(uname -s)"
  case $(uname -m) in
    x86_64|amd64) arch=x86_64 ;;
    aarch64|arm64) arch=aarch64 ;;
    *) fail "there is no bao for $(uname -m), only for x86_64 and aarch64" ;;
  esac
  for tool in tar gzip sha256sum; do
    command -v "$tool" > /dev/null || fail "$tool is needed"
  done
  if command -v curl > /dev/null; then
    get() { curl -fsSL --retry 3 -o "$2" "$1"; }
  elif command -v wget > /dev/null; then
    get() { wget -q -O "$2" "$1"; }
  else
    fail "curl or wget is needed"
  fi

  if [ -n "$version" ]; then from=$releases/download/v$version; else from=$releases/latest/download; fi
  name=bao-linux-$arch
  mkdir -p "$directory/bin"
  # In the directory itself, so that the last step only renames.
  new=$(mktemp -d "$directory/new.XXXXXX")
  trap 'rm -rf "$new"' EXIT
  trap 'exit 1' HUP INT TERM
  echo "Downloading bao${version:+ $version} for Linux on $arch"
  get "$from/SHA256SUMS" "$new/SHA256SUMS" || fail "could not download $from/SHA256SUMS${version:+; is there a version $version?}"
  get "$from/$name.tar.gz" "$new/$name.tar.gz" || fail "could not download $from/$name.tar.gz"
  grep "  $name.tar.gz\$" "$new/SHA256SUMS" > "$new/sum" || fail "SHA256SUMS does not name $name.tar.gz"
  (cd "$new" && sha256sum -c sum > /dev/null 2>&1) || fail "the download is damaged: its checksum is not the published one"
  tar -xzf "$new/$name.tar.gz" -C "$new"

  # Before anything is replaced.
  got=$("$new/$name/bao" -v 2> "$new/error") || {
    cat "$new/error" >&2
    fail "bao does not start on this system. It needs glibc 2.34 or newer and libstdc++: Debian 12, Ubuntu 22.04, Fedora 35, RHEL 9, or later ones. Alpine and others with musl do not work"
  }
  # A bao that is running keeps its file.
  mv -f "$new/$name/bao" "$directory/bin/bao"
  rm -rf "$directory/doc"
  mv "$new/$name" "$directory/doc"
  echo "Installed bao $got as $directory/bin/bao"

  case ":${PATH:-}:" in
    *":$directory/bin:"*) ;;
    *)
      echo
      echo "To run it as \`bao\`, add this line to the file your shell reads at its start (~/.bashrc, ~/.zshrc):"
      echo
      echo "  export PATH=\"$directory/bin:\$PATH\""
      ;;
  esac
}

main "$@"
