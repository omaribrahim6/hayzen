#!/usr/bin/env bash
# Prints the ids of the universities in the latest published Hayzen release, comma separated.
# The site builds from main, so it needs this to tell schools students can use today from
# schools that arrive with the next release. Needs gh and the release tags.
set -euo pipefail
cd "$(dirname "$0")"
tag="$(gh release view --json tagName --jq .tagName)"
git show "$tag:packages/core/src/universities.ts" |
  grep -oP '^      id: "\K[a-z0-9_-]+(?=",$)' | paste -sd, -
