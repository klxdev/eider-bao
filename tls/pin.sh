# The TLS library under node:tls: libssl of AWS-LC, whose libcrypto comes with the Eider toolchain.
# Both have to be of the same release, so change this with the toolchain (core/crypto/awslc/PIN of
# eider-lang names its release); tls/build.sh checks that they agree. The source is the package of
# aws-lc-rs, which has the same files as the release and is much smaller.
AWSLC_VERSION=5.12.0
AWSLC_CRATE=0.47.0
AWSLC_URL=https://static.crates.io/crates/aws-lc-sys/aws-lc-sys-$AWSLC_CRATE.crate
AWSLC_SHA256=8bfbe32ac36b3c428696ce315464181bc4029d689fd58e3f2a4e58c252242f52
