#!/usr/bin/env bash
# `bao install` and `bao add`, against a registry of packages made here.
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd)
bao=$here/../../build/bao
tmp=$(cd "$(mktemp -d)" && pwd -P)
server=
trap '[ -n "$server" ] && kill "$server" 2>/dev/null; rm -rf "$tmp"' EXIT
failed=0
check() { [ "$2" = "$3" ] || { printf 'FAIL install: %s\n  expected: %s\n  actual:   %s\n' "$1" "$2" "$3"; failed=1; }; }
has() { [[ $3 == *"$2"* ]] || { printf 'FAIL install: %s\n  expected: ... %s ...\n  actual:   %s\n' "$1" "$2" "$3"; failed=1; }; }

# publish name version [more fields of package.json]: its index.js exports "name@version"
publish() {
  local name=$1 version=$2 more=${3:+, $3} dir=$tmp/registry/$1 build=$tmp/build
  rm -rf "$build"; mkdir -p "$build/package/lib" "$dir"
  local json="\"name\": \"$name\", \"version\": \"$version\"$more"
  echo "{ $json, \"type\": \"module\", \"exports\": { \".\": \"./lib/index.js\", \"./package.json\": \"./package.json\" } }" > "$build/package/package.json"
  echo "export default '$name@$version';" > "$build/package/lib/index.js"
  printf '#!/bin/sh\necho %s\n' "$name" > "$build/package/cli"
  tar -C "$build" -czf "$dir/$version.tgz" package
  meta "$name" "$version" "$json" "$dir/$version.tgz"
}
meta() { # name version fields archive
  local sum; sum=$(sha512sum "$4" | cut -d' ' -f1 | perl -ne 'chomp; print pack "H*", $_' | base64 -w0)
  echo "\"$2\": { $3, \"dist\": { \"tarball\": \"REGISTRY/$1/$2.tgz\", \"integrity\": \"sha512-$sum\" } }" >> "$tmp/registry/$1/versions"
  echo "{ \"dist-tags\": { \"latest\": \"${latest:-$2}\", \"old\": \"1.0.0\" }, \"versions\": { $(paste -sd, "$tmp/registry/$1/versions") } }" > "$tmp/registry/$1/meta.json"
}
publish leaf 1.0.0; publish leaf 1.2.0; publish leaf 2.0.0; latest=2.0.0 publish leaf 2.1.0-beta.1
latest=1.1.0 publish chosen 1.1.0; latest=1.1.0 publish chosen 1.5.0
publish branch 1.0.0 '"dependencies": { "leaf": "^1.0.0", "@scope/x": "*" }, "bin": { "branch": "./cli" }'
publish @scope/x 3.0.0 '"dependencies": { "leaf": "1.0.0" }, "bin": "cli"'
publish plugin 1.0.0 '"peerDependencies": { "host": "^1", "maybe": "1" }, "peerDependenciesMeta": { "maybe": { "optional": true } }'
publish host 1.0.0; publish host 2.0.0
publish choosy 1.0.0 '"os": ["win32"]'; publish scripted 1.0.0 '"hasInstallScript": true'
publish loop-a 1.0.0 '"dependencies": { "loop-b": "1" }'; publish loop-b 1.0.0 '"dependencies": { "loop-a": "1" }'
publish bad-sum 1.0.0; echo more >> "$tmp/registry/bad-sum/1.0.0.tgz"
mkdir -p "$tmp/registry/escapes" "$tmp/e/package"; echo x > "$tmp/e/evil"
tar -C "$tmp/e/package" -P --transform 's,^,package/,' -czf "$tmp/registry/escapes/1.0.0.tgz" ../evil 2>/dev/null
meta escapes 1.0.0 '"name": "escapes", "version": "1.0.0"' "$tmp/registry/escapes/1.0.0.tgz"
long=$(printf 'd%.0s' {1..90}); mkdir -p "$tmp/l/package/$long/$long" "$tmp/registry/long"; echo long > "$tmp/l/package/$long/$long/é"; echo '{}' > "$tmp/l/package/package.json"
tar -C "$tmp/l" --format=pax -czf "$tmp/registry/long/1.0.0.tgz" package; meta long 1.0.0 '"name": "long", "version": "1.0.0"' "$tmp/registry/long/1.0.0.tgz"
tar -C "$tmp/l" --format=gnu -czf "$tmp/registry/long/2.0.0.tgz" package; meta long 2.0.0 '"name": "long", "version": "2.0.0"' "$tmp/registry/long/2.0.0.tgz"

"$bao" "$here/registry.mjs" "$tmp/registry" "$tmp/port" & server=$!
for _ in $(seq 100); do [ -s "$tmp/port" ] && break; sleep 0.05; done
export NPM_CONFIG_REGISTRY=http://127.0.0.1:$(cat "$tmp/port")/ BAO_CACHE=$tmp/cache
asked() { curl -s "${NPM_CONFIG_REGISTRY}log"; }

project() { rm -rf "$tmp/app"; mkdir "$tmp/app"; cd "$tmp/app" || exit; echo "$1" > package.json; }
install() { timeout 20 "$bao" "${@:-install}" 2>&1; echo "code $?"; }
version() { sed -n 's/.*"version": "\([^"]*\)".*/\1/p' "$1/package.json" 2>/dev/null || echo none; }

project '{ "dependencies": { "branch": "1", "leaf": "^2", "chosen": "1" }, "devDependencies": { "short": "npm:@scope/x@3" } }'
out=$(install)
has "says what it did" "+ branch 1.0.0" "$out"; has "exit code" "code 0" "$out"
check "the newest that fits" 2.0.0 "$(version node_modules/leaf)"
check "what latest names, if it fits" 1.1.0 "$(version node_modules/chosen)"
check "another version goes inside" 1.2.0 "$(version node_modules/branch/node_modules/leaf)"
check "a scope" 3.0.0 "$(version node_modules/@scope/x)"
check "and inside that" 1.0.0 "$(version node_modules/@scope/x/node_modules/leaf)"
check "an alias" 3.0.0 "$(version node_modules/short)"
check "a command" branch "$(node_modules/.bin/branch)"
check "a command named after its package" @scope/x "$(node_modules/.bin/x)"
echo "import a from 'leaf'; import b from 'branch'; import c from 'short'; console.log(a, b, c);" > main.mjs
check "imports" "leaf@2.0.0 branch@1.0.0 @scope/x@3.0.0" "$("$bao" main.mjs 2>&1)"

ignored=$(asked); lock=$(cat bao.lock)
has "a second time" "0 written" "$(install)"
rm -rf node_modules; has "from the lock and the cache" "code 0" "$(install)"
check "asks the registry nothing" "" "$(asked)"
rm -rf "$BAO_CACHE" node_modules; has "from the lock alone" "code 0" "$(install)"
check "asks only for archives" "" "$(asked | tr ' ' '\n' | grep -v '\.tgz$')"
check "the lock stays" "$lock" "$(cat bao.lock)"
latest=2.2.0 publish leaf 2.2.0
sed -i 's/"chosen": "1"/"host": "1"/' package.json
has "not frozen" "code 1" "$(install install --frozen-lockfile)"
[ -d node_modules/chosen ] || check "frozen changes nothing" there gone
out=$(install); check "what is not needed goes" gone "$([ -d node_modules/chosen ] || echo gone)"
check "locked versions stay" 2.0.0 "$(version node_modules/leaf)"
has "frozen" "code 0" "$(install install --frozen-lockfile)"

out=$(install add chosen leaf@old -d); has "add" "code 0" "$out"
check "package.json" '{ "dependencies": { "branch": "1", "host": "1" }, "devDependencies": { "chosen": "^1.1.0", "leaf": "^1.0.0", "short": "npm:@scope/x@3" } }' "$(tr -s ' \n' ' ' < package.json | sed 's/ $//')"
project '{}'; rm package.json; has "add without package.json" "code 0" "$(install add leaf)"
check "makes one" '{ "dependencies": { "leaf": "^2.2.0" } }' "$(tr -s ' \n' ' ' < package.json | sed 's/ $//')"

project '{ "dependencies": { "plugin": "1" } }'; out=$(install)
check "a peer" 1.0.0 "$(version node_modules/host)"; check "not an optional one" none "$(version node_modules/maybe || echo none)"
project '{ "dependencies": { "plugin": "1", "host": "2" } }'; has "a peer that does not fit" "warning: plugin wants host ^1, but the project has 2.0.0" "$(install)"
project '{ "optionalDependencies": { "choosy": "1", "nothere": "1", "leaf": "1" } }'; out=$(install); has "optional ones may be missing" "code 0" "$out"
check "but not the others" 1.2.0 "$(version node_modules/leaf)"
project '{ "dependencies": { "loop-a": "1" } }'; has "a circle" "2 packages" "$(install)"
project '{ "dependencies": { "long": "1", "long2": "npm:long@2" } }'; out=$(install)
check "long paths" "long long" "$(cat "node_modules/long/$long/$long/é" "node_modules/long2/$long/$long/é" 2>&1 | paste -sd' ')"
project '{ "dependencies": { "scripted": "1" } }'; has "install scripts" "the install script of scripted was not run" "$(install)"

refuses() { # name dependencies message
  project "{ \"dependencies\": { $2 } }"
  local out; out=$(install); has "$1" "$3" "$out"; has "$1: exit code" "code 1" "$out"
  [ -e bao.lock ] && check "$1: no lock" "" bao.lock
}
refuses "a wrong checksum" '"bad-sum": "1"' "bad-sum@1.0.0: the archive does not have the checksum"
refuses "a file outside" '"escapes": "1"' "a file outside the package"
check "and nothing is written there" "" "$(find "$tmp/app" -name evil)"
refuses "no such package" '"nothere": "1"' "nothere: not found in the registry"
refuses "no such version" '"leaf": "^9"' "leaf: no version fits ^9"
refuses "a name with .." '"../x": "1"' "is not a package name"
refuses "git" '"leaf": "github:a/b"' "only packages from a registry"
refuses "another system" '"choosy": "1"' "does not run on Linux"
project '{'; has "package.json that is not JSON" "package.json is not valid" "$(install)"
[ $failed = 0 ] && echo "all install tests passed"
exit $failed
