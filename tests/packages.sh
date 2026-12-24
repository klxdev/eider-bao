#!/usr/bin/env bash
# Package resolution. Builds a project with installed packages and imports from it.
# With --node, runs the cases that Node must agree on with Node instead, to check them.
set -uo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
runtime=("$root/build/bao") node=
[ "${1:-}" = --node ] && runtime=(node --no-deprecation) node=1
tmp=$(cd "$(mktemp -d)" && pwd -P)
trap 'rm -rf "$tmp"' EXIT
failed=0

file() { mkdir -p "$(dirname "$tmp/$1")"; printf '%s\n' "$2" > "$tmp/$1"; }
says() { file "$1" "export default '${2:-$1}';"; } # a module that exports its own name
package() { file "$1/package.json" "$2"; }

try() { # name importing-file import-statement-or-specifier expected
  local code=$3
  [[ $code == *" "* ]] || code="import x from '$code'; console.log(x);"
  file "$2" "$code"
  local out; out=$(cd "$tmp" && timeout 10 "${runtime[@]}" "$tmp/$2" 2>&1)
  case $4 in
    error:*) [ -n "$node" ] && { [[ $out == *Error* ]] && return; }
      [[ $out == *"${4#error:}"* ]] && return ;;
    *) [ "$out" = "$4" ] && return ;;
  esac
  printf 'FAIL %s\n  expected: %s\n  actual:   %s\n' "$1" "$4" "$(head -5 <<< "$out")"
  failed=1
}
only_bao() { [ -n "$node" ] || try "$@"; }

package . '{ "name": "app", "type": "module", "exports": { ".": "./self.mjs", "./sub": "./app/sub.mjs" },
  "imports": { "#config": { "browser": "./wrong.mjs", "default": "./app/config.mjs" }, "#lib/*": "./app/lib/*.mjs",
    "#dep": "plain", "#none": null } }'
says self.mjs; says app/sub.mjs; says app/config.mjs; says app/lib/a.mjs; says app/lib/deep/b.mjs

package node_modules/plain '{ "name": "plain", "type": "module", "main": "./lib/start.js" }'
says node_modules/plain/lib/start.js plain; says node_modules/plain/other.js plain/other
package node_modules/noext '{ "type": "module", "main": "lib/start" }'; says node_modules/noext/lib/start.js noext
package node_modules/both '{ "type": "module", "main": "./main.js", "module": "./module.js" }'
says node_modules/both/main.js main; says node_modules/both/module.js module
mkdir -p "$tmp/node_modules/bare"; says node_modules/bare/index.js bare

package node_modules/@s/cond '{ "type": "module", "exports": {
  ".": { "require": "./wrong.js", "browser": "./wrong.js", "node": { "worker": "./wrong.js" }, "import": "./esm.js", "default": "./wrong.js" },
  "./array": [ { "browser": "./wrong.js" }, "./array.js" ],
  "./features/*": "./src/*.js", "./features/private/*": null, "./features/x-*": "./x/*.js", "./*.css": "./css/*.js",
  "./gone": "./gone.js", "./out": "../plain/other.js", "./package.json": "./package.json" } }'
for f in wrong esm array src/a src/b/c src/private/k x/1 css/main secret; do says "node_modules/@s/cond/$f.js" "cond/$f"; done
package node_modules/sugar '{ "type": "module", "exports": "./s.js", "main": "./wrong.js" }'
says node_modules/sugar/s.js sugar; says node_modules/sugar/wrong.js wrong
package node_modules/broken '{ "exports": '

package node_modules/outer '{ "type": "module", "main": "./index.js" }'
file node_modules/outer/index.js "import inner from 'inner'; import plain from 'plain'; export default inner + ' ' + plain;"
package node_modules/outer/node_modules/inner '{ "type": "module", "main": "./i.js" }'
says node_modules/outer/node_modules/inner/i.js "nested inner"
package node_modules/inner '{ "type": "module", "main": "./i.js" }'; says node_modules/inner/i.js "top inner"

# as a workspace or `npm link` installs it
package linked/pkg '{ "name": "linked", "type": "module", "main": "./index.js" }'
file linked/pkg/index.js "export const token = {}; export default import.meta.url.split('/').slice(-3).join('/');"
ln -s ../linked/pkg "$tmp/node_modules/linked"

try "main" a.mjs plain plain
try "a file of a package" a.mjs plain/other.js plain/other
try "main without extension" a.mjs noext noext
try "index.js without package.json" a.mjs bare bare
try "from a directory below" deep/er/a.mjs plain plain
try "conditions in the package's order" a.mjs @s/cond cond/esm
try "the first target that holds" a.mjs @s/cond/array cond/array
try "a pattern" a.mjs @s/cond/features/a cond/src/a
try "a pattern over a slash" a.mjs @s/cond/features/b/c cond/src/b/c
try "the longest pattern" a.mjs @s/cond/features/x-1 cond/x/1
try "a pattern with an ending" a.mjs @s/cond/main.css cond/css/main
try "a pattern set to null" a.mjs @s/cond/features/private/k "error:does not export ./features/private/k"
try "a file that is not exported" a.mjs @s/cond/secret.js "error:does not export ./secret.js"
try "an exported file that is missing" a.mjs @s/cond/gone "error:cond/gone.js"
try "a target outside the package" a.mjs @s/cond/out "error:outside the package"
try "a package.json that is exported" a.mjs "import x from '@s/cond/package.json' with { type: 'json' }; console.log(typeof x.exports);" object
try "exports as a string" a.mjs sugar sugar
try "exports as a string has no other files" a.mjs sugar/wrong.js "error:does not export ./wrong.js"
try "the nearest node_modules" a.mjs outer "nested inner plain"
try "own name" app/a.mjs app self.mjs
try "own name, other export" app/a.mjs app/sub app/sub.mjs
try "imports" app/a.mjs '#config' app/config.mjs
try "imports with a pattern" app/a.mjs '#lib/deep/b' app/lib/deep/b.mjs
try "imports naming a package" app/a.mjs '#dep' plain
try "imports set to null" app/a.mjs '#none' "error:has no import #none"
try "imports without the name" app/a.mjs '#other' "error:has no import #other"
try "a linked package is at its real place" a.mjs linked linked/pkg/index.js
try "a linked package is one module" a.mjs \
  "import { token as a } from 'linked'; import { token as b } from './linked/pkg/index.js'; console.log(a === b);" true
try "not installed" a.mjs nothere "error:the package nothere is not installed"
try "not installed, with a scope" a.mjs @s/nothere/x "error:the package @s/nothere is not installed"
try "a scope alone" a.mjs @s "error:not a valid package name"
try "a package.json that is not JSON" a.mjs broken "error:broken/package.json is not valid"
# `main` as in Node, not `module`, and `.js` before the `.mjs` and `.ts` next to it
try 'main, not module' app/both.mjs both main
mkdir -p "$tmp/node_modules/pair"; echo 'module.exports = "js"' > "$tmp/node_modules/pair/index.js"; says node_modules/pair/index.mjs mjs; says node_modules/pair/index.ts ts
try '.js first in packages' app/pair.cjs "console.log(require('pair'), require('../node_modules/pair'));" 'js js'

# Bun's additions
says app/none.ts; says app/two.tsx; says app/two.js; says app/written.mts; says app/dir/index.ts
package app/dir2 '{ "main": "start" }'; says app/dir2/start.mjs; says app/data.json.mjs
says node_modules/plain/typed.ts
only_bao "no extension" app/a.mjs ./none app/none.ts
only_bao "no extension: .tsx before .js" app/a.mjs ./two app/two.tsx
only_bao ".js written, .ts there" app/a.mjs ./none.js app/none.ts
only_bao ".mjs written, .mts there" app/a.mjs ./written.mjs app/written.mts
only_bao ".js written and there" app/a.mjs ./two.js app/two.js
only_bao "a directory" app/a.mjs ./dir app/dir/index.ts
only_bao "a directory with a package.json" app/a.mjs ./dir2 app/dir2/start.mjs
only_bao "the directory itself" app/dir/a.mjs . app/dir/index.ts
only_bao "the directory above it" app/dir/deep/a.mjs .. app/dir/index.ts
only_bao "the directory above" app/lib/deep/c.mjs ../../dir app/dir/index.ts
only_bao "a package's file without extension" a.mjs plain/other plain/other
only_bao "missing" app/a.mjs ./missing "error:no such file"

file web/tsconfig.json '{
  // comments, and commas at the end
  "compilerOptions": { /* paths */ "paths": { "@/*": ["./missing/*", "./src/*"], "@/exact": ["./src/special.ts"], "addr": ["./src/url//x.ts"], }, },
}'
says web/src/a/b.ts; says web/src/special.ts; says web/src/url/x.ts
only_bao "tsconfig paths" web/m.mjs @/a/b web/src/a/b.ts
only_bao "tsconfig paths, exact" web/m.mjs @/exact web/src/special.ts
only_bao "tsconfig paths, // in a string" web/m.mjs addr web/src/url/x.ts
only_bao "tsconfig paths, then packages" web/m.mjs plain plain
file web/child/tsconfig.json '{ "extends": ["nothere/tsconfig", "../tsconfig"], "compilerOptions": { "strict": true } }'
only_bao "tsconfig extends" web/child/m.mjs @/a/b web/src/a/b.ts
file based/tsconfig.json '{ "compilerOptions": { "baseUrl": "./src" } }'; says based/src/util/x.ts
only_bao "tsconfig baseUrl" based/m.mjs util/x based/src/util/x.ts
file loop/tsconfig.json '{ "extends": "./tsconfig.json" }'
only_bao "tsconfig extends itself" loop/m.mjs plain "error:extends too many files"

[ $failed = 0 ] && echo "all package tests passed"
exit $failed
