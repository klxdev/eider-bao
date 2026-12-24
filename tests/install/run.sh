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
version() { sed -n 's/.*"version": "\([^"]*\)".*/\1/p' "$1/package.json" 2>/dev/null; }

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
refuses "a place that is unknown" '"leaf": "ftp://x/y"' "bao does not know where to find this"
refuses "another system" '"choosy": "1"' "does not run on Linux"
project '{'; has "package.json that is not JSON" "package.json is not valid" "$(install)"

# Workspaces
pkg() { mkdir -p "$1"; echo "$2" > "$1/package.json"; }
fields() { tr -s ' \n' ' ' < "$1" | sed 's/ $//'; }
project '{ "name": "all", "workspaces": ["packages/*", "apps/**", "!packages/not"], "dependencies": { "leaf": "^2" } }'
pkg packages/one '{ "name": "one", "version": "1.0.0", "type": "module", "exports": "./index.js", "dependencies": { "leaf": "1.0.0", "chosen": "1" }, "bin": { "one": "./cli" } }'
printf '#!/bin/sh\necho one\n' > packages/one/cli
echo 'import leaf from "leaf"; export default `one with ${leaf}`;' > packages/one/index.js
pkg packages/not '{ "name": "not" }'
pkg apps/web/site '{ "name": "@all/site", "type": "module", "dependencies": { "one": "workspace:*", "host": "1" }, "devDependencies": { "branch": "1" }, "scripts": { "who": "branch" } }'
echo 'import one from "one"; import host from "host"; console.log(one, host);' > apps/web/site/main.js
out=$(install); has "workspaces" "code 0" "$out"
check "one is a link" "../packages/one" "$(readlink node_modules/one)"; check "one in a scope" "../../apps/web/site" "$(readlink node_modules/@all/site)"
check "what they share is at the top" "2.2.0 1.1.0 1.0.0" "$(version node_modules/leaf) $(version node_modules/chosen) $(version node_modules/host)"
check "another version is in the workspace" 1.0.0 "$(version packages/one/node_modules/leaf)"
check "not one that is left out" "" "$(ls -d node_modules/not 2>/dev/null)"
check "they import each other" "one with leaf@1.0.0 host@1.0.0" "$(cd apps/web/site && "$bao" main.js 2>&1)"
check "their commands" "one" "$(node_modules/.bin/one)"; check "commands from the top" "branch" "$(cd apps/web/site && "$bao" run who 2>/dev/null)"
lock=$(cat bao.lock); has "again" "0 written" "$(cd packages/one && install)"; check "the same lock" "$lock" "$(cat bao.lock)"
rm -rf node_modules packages/one/node_modules; has "from the lock" "code 0" "$(install install --frozen-lockfile)"; check "in the workspace" 1.0.0 "$(version packages/one/node_modules/leaf)"
out=$(cd packages/one && install add host@2); has "add in a workspace" "code 0" "$out"
has "is in its package.json" '"host": "2"' "$(cat packages/one/package.json)"; check "and in the workspace" 2.0.0 "$(version packages/one/node_modules/host)"
sed -i 's/workspace:\*/^7/' apps/web/site/package.json; has "a version that no workspace has" "one: not found in the registry" "$(install)"
project '{ "workspaces": ["../x"] }'; has "a workspace outside" "is outside of the project" "$(install)"
project '{ "dependencies": { "x": "workspace:*" } }'; has "no such workspace" "there is no workspace of this name" "$(install)"

# remove, update, production
project '{ "dependencies": { "branch": "1", "chosen": "1" }, "devDependencies": { "host": "1" } }'; out=$(install)
has "remove" "code 0" "$(install remove chosen host)"
check "from package.json" '{ "dependencies": { "branch": "1" } }' "$(fields package.json)"; check "and node_modules" "none none" "$(version node_modules/chosen || echo none) $(version node_modules/host || echo none)"
has "remove what is not there" "package.json does not have chosen" "$(install remove chosen)"
project '{ "dependencies": { "grows": "^1.0.0" }, "devDependencies": { "host": "1" } }'
publish grows 1.0.0; out=$(install); publish grows 1.1.0; publish grows 2.0.0
rm -rf node_modules; out=$(install); check "the lock holds" 1.0.0 "$(version node_modules/grows)"
out=$(install update); check "update" 1.1.0 "$(version node_modules/grows)"
out=$(install update --latest grows); check "update --latest" "2.0.0 1.0.0" "$(version node_modules/grows) $(version node_modules/host)"; has "changes package.json" '"grows": "^2.0.0"' "$(cat package.json)"
has "production" "code 0" "$(install install --production)"; check "without devDependencies" "2.0.0 none" "$(version node_modules/grows) $(version node_modules/host || echo none)"
out=$(install); check "and with them again" 1.0.0 "$(version node_modules/host)"
out=$(install add -E chosen); has "exact" '"chosen": "1.1.0"' "$(cat package.json)"

# overrides and resolutions
project '{ "dependencies": { "branch": "1", "leaf": "^2" }, "overrides": { "leaf": "$leaf", "@scope/x": { "leaf": "1.2.0" } } }'; out=$(install)
check "overrides" "2.2.0 none 1.2.0" "$(version node_modules/leaf) $(version node_modules/branch/node_modules/leaf || echo none) $(version node_modules/@scope/x/node_modules/leaf)"
sed -i 's/1.2.0/1.0.0/' package.json; out=$(install); check "changed ones are followed" 1.0.0 "$(version node_modules/@scope/x/node_modules/leaf)"
project '{ "dependencies": { "branch": "1", "@scope/x": "3" }, "resolutions": { "branch/leaf": "2.0.0" } }'; out=$(install)
check "resolutions" "2.0.0 1.0.0" "$(version node_modules/leaf) $(version node_modules/@scope/x/node_modules/leaf)"

# other places than a registry
project '{ "dependencies": { "local": "file:../local", "linked": "link:../local", "packed": "file:./packed.tgz" } }'
rm -rf ../local; pkg ../local '{ "name": "local", "version": "0.1.0", "type": "module", "exports": "./index.js", "dependencies": { "leaf": "1.0.0" } }'
echo 'export default 1;' > ../local/index.js; mkdir -p ../local/node_modules/junk; cp ../registry/host/1.0.0.tgz packed.tgz
out=$(install); has "local packages" "code 0" "$out"
check "a copy, and what it needs" "0.1.0 1.0.0" "$(version node_modules/local) $(version node_modules/leaf)"; check "without its node_modules" "" "$(ls -d node_modules/local/node_modules 2>/dev/null)"
check "a link" "../../local" "$(readlink node_modules/linked)"; check "an archive" 1.0.0 "$(version node_modules/packed)"
echo 'export default 2;' > ../local/index.js; out=$(install); check "changes are copied" "export default 2;" "$(cat node_modules/local/index.js)"
sed -i 's/"leaf": "1.0.0"/"leaf": "2.0.0"/' ../local/package.json; out=$(install); check "and what it needs then" 2.0.0 "$(version node_modules/leaf)"
rm -rf ../repo; git init -q -b main ../repo; pkg ../repo '{ "name": "from-git", "version": "1.0.0", "dependencies": { "leaf": "1" } }'
g() { git -C ../repo -c user.name=t -c user.email=t@example.com "$@" > /dev/null; }
g add -A; g commit -qm 1; g tag v1.0.0; sed -i 's/"1.0.0"/"1.1.0"/' ../repo/package.json; g commit -qam 2; g tag v1.1.0; sed -i 's/"1.1.0"/"2.0.0"/' ../repo/package.json; g commit -qam 3
project "{ \"dependencies\": { \"a\": \"git+file://$tmp/repo\", \"b\": \"git+file://$tmp/repo#v1.0.0\", \"c\": \"git+file://$tmp/repo#semver:^1\" } }"
out=$(install); has "git" "code 0" "$out"; check "the branch, a tag and a range" "2.0.0 1.0.0 1.1.0 1.2.0" "$(version node_modules/a) $(version node_modules/b) $(version node_modules/c) $(version node_modules/leaf)"
sed -i 's/"2.0.0"/"3.0.0"/' ../repo/package.json; g commit -qam 4; rm -rf node_modules; out=$(install); check "the lock has the commit" 2.0.0 "$(version node_modules/a)"
out=$(install add leaf@2); check "also when something else changes" 2.0.0 "$(version node_modules/a)"
out=$(install update a); check "update takes the new one" 3.0.0 "$(version node_modules/a)"
has "add from git" "code 0" "$(install add "git+file://$tmp/repo#v1.1.0")"; has "under its name" '"from-git": "git+file' "$(cat package.json)"
has "no such branch" "the repository has no nope" "$(install add "x@git+file://$tmp/repo#nope")"
has "add an address" "code 0" "$(install add "${NPM_CONFIG_REGISTRY}host/1.0.0.tgz")"; check "of an archive" 1.0.0 "$(version node_modules/host)"

# tokens, and registries for scopes
"$bao" "$here/registry.mjs" "$tmp/registry" "$tmp/port2" secret & second=$!
for _ in $(seq 100); do [ -s "$tmp/port2" ] && break; sleep 0.05; done
private=127.0.0.1:$(cat "$tmp/port2")
publish @private/thing 1.0.0 '"dependencies": { "leaf": "1" }'
project '{ "dependencies": { "@private/thing": "1", "leaf": "1" } }'
echo "@private:registry=http://$private" > .npmrc; rm -rf "$BAO_CACHE"; ignored=$(asked)
has "without a token" "answered 401: check the token" "$(install)"
printf '//%s/:_authToken=${SECRET}\n' "$private" >> .npmrc
out=$(SECRET=secret install); has "a token from the environment" "code 0" "$out"; check "the scope's registry" 1.0.0 "$(version node_modules/@private/thing)"
check "the token goes to no other server" "" "$(curl -s "${NPM_CONFIG_REGISTRY}tokens")"
kill "$second"

# scripts
publish built 1.0.0 '"hasInstallScript": true, "scripts": { "postinstall": "branch > made; echo $npm_package_name" }, "dependencies": { "branch": "1" }'
project '{ "name": "own", "dependencies": { "built": "1" }, "scripts": { "preinstall": "echo pre", "prepare": "ls node_modules" } }'
out=$(install); has "its script is not run" "the install script of built was not run" "$out"; [ -e node_modules/built/made ] && check "really not" "" made
has "but the project's own" "branch
built" "$out"; has "not with --ignore-scripts" "code 0" "$(install install --ignore-scripts)"
sed -i 's/"name": "own"/"name": "own", "trustedDependencies": ["built"]/' package.json; out=$(install); check "if the project trusts it" branch "$(cat node_modules/built/made 2>&1)"
publish breaks 1.0.0 '"hasInstallScript": true, "scripts": { "install": "exit 3" }'
project '{ "dependencies": { "breaks": "1" }, "trustedDependencies": ["breaks"] }'; has "a script that fails" "the script install of breaks failed with exit code 3" "$(install)"
project '{ "optionalDependencies": { "choosy": "1" } }'; out=$(install); has "other systems are in the lock" '"win32"' "$(cat bao.lock)"; check "but not installed" none "$(version node_modules/choosy || echo none)"
[ $failed = 0 ] && echo "all install tests passed"
exit $failed
