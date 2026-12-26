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

`node:zlib` uses **zlib**, **Brotli** and **zstd**, linked statically from the releases named in
[codecs/pin.sh](codecs/pin.sh). zlib is under the zlib licence, Brotli under the MIT licence, and zstd under
its BSD licence, one of the two it offers. The build puts their texts in `codecs/out/licences`.

TLS and `node:crypto` use **AWS-LC**, linked statically from the Eider toolchain. Its TLS library, for
`node:tls` and `node:https`, is built here from the same release, named in [tls/pin.sh](tls/pin.sh). It is under the Apache
License 2.0 or the ISC licence, and parts of it are under others: [licences/aws-lc](licences/aws-lc) lists them.

A release of bao has all these texts in `licences`, beside this file.

## Programs made with `bao build --compile`

Such an executable is `bao` with your program at its end, so whoever you give it to gets
JavaScriptCore, ICU, AWS-LC and the compression libraries too. Your program keeps its own licence, but for these parts:

- say that the executable contains them, and pass on this file and the licences in `engine/out/licences`
  (which the published engine has too), `codecs/out/licences` and `licences`;
- say where their sources are: `engine/pin.sh`, `engine/patches` and `engine/build.sh` of the version of
  bao that you used;
- let the people who get it change JavaScriptCore and use the result with your program. They can build
  `bao` with a changed engine as above and append your program to it: it is the last part of the
  executable, followed by its length in 8 bytes and a mark of 16. Terms that forbid this, or reverse
  engineering for it, do not go with the LGPL.

This is a summary and not legal advice; the licences decide.
