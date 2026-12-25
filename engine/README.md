# The engine

bao runs on JavaScriptCore, built from a stable WebKitGTK release with the patches in `patches/`.

- `pin.sh` names the release and its commit, and the ICU release that is linked in.
- `build.sh` fetches it, applies the patches and builds `out/`. It does nothing when `out/` matches
  the pin, the patches and the script.
- `fetch.sh` downloads `out/` instead, when it is published and its checksum is in `prebuilt`.
- `newer.sh` prints a stable release newer than the pin. A workflow runs it every week and opens an
  issue.

## Patches

| Patch | What it is for |
|---|---|
| `async-context.patch` | `AsyncLocalStorage`: a value that promise reactions and `await` keep from when they are registered until they run (`VM::asyncContext`) |

Keep them few and small: each is work whenever the pin moves. Lines of ours in the engine have a
comment that starts with `bao:`.

To change a patch, edit the sources in the work directory (`BAO_ENGINE_WORK`), run `ninja -C build jsc`
there, then write the patch again from `git diff` in `src` and copy it to `applied.patch` next to `src`.

## ICU

ICU is built from its own release as static libraries with all its data, which is 33 MB of the binary.
To move it, change the version in `pin.sh` and take the checksum from `SHASUM512.txt` on the release page.

## Moving the pin

1. `engine/newer.sh`, and read https://webkitgtk.org/security.html for what the release fixes.
2. Put the tag and the commit it points to (`git ls-remote`, the line that ends in `^{}`) in `pin.sh`.
3. `scripts/build.sh`. It moves the sources to the new release and applies the patches. When one no
   longer applies, make it again on the new sources. When the engine's interface changed, `host/`
   stops compiling: the method table in `host/global.cpp` is listed entry by entry for that.
4. Push, and wait for the workflow `Portable build`: it publishes the engine. Add the line it prints at the
   end to `prebuilt`. The same goes for every change of `pin.sh`, `build.sh` or the patches.
5. `tests/test.sh`, `tests/samples/run.sh`, `tests/wpt/run.sh` and `bench/http/run.sh`, before and after.
