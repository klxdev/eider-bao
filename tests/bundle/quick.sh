#!/usr/bin/env bash
# What tests/test.sh runs of the bundler's tests
exec "$(dirname "$0")/run.sh" --quick
