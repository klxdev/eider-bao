# Third-party code

The code of this repository is under the [Apache License 2.0](LICENSE). What `bao` is linked with
has licences of its own:

`bao` links statically to **JavaScriptCore**, with WTF and bmalloc, from
[WebKit](https://github.com/WebKit/WebKit). The exact release is pinned in
[engine/pin.sh](engine/pin.sh). WebKit's files are under BSD-style licences and the
[GNU LGPL](https://www.gnu.org/licenses/old-licenses/lgpl-2.1.html) version 2 or later, as
each file says; none of its source is kept in this repository.

The LGPL lets you change the library and relink the program. Everything needed to do that is
here: `engine/build.sh` fetches and builds the pinned source, and `scripts/build.sh` compiles
this repository's code and links it. The published engine (`engine/fetch.sh`) is made the same way. To use a changed engine, edit the files in
`engine/work/src`, delete `engine/out`, and run `BAO_ENGINE=source scripts/build.sh` again.

`bao` also links statically to **ICU** with all its data, from the
[ICU](https://github.com/unicode-org/icu) release named in [engine/pin.sh](engine/pin.sh). It is under the
[Unicode licence](https://www.unicode.org/license.txt), and parts of it are under others: ICU's own
`LICENSE` lists them, and the build puts it in `engine/out/licences`.
