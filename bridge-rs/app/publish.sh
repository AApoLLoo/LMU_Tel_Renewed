#!/usr/bin/env bash
# Publishes the installer that the signed build just made. Usage, from main once pushed: app/publish.sh <notes.md>
# GitHub makes the release from the branch pushed here (.github/workflows/release.yml), then removes it.
set -euo pipefail
notes=$(realpath "$1")
cd "$(dirname "$0")/../.."
[ "$(git rev-parse HEAD)" = "$(git rev-parse origin/main)" ] || { echo "Push main first" >&2; exit 1; }

version=$(node -p "require('./bridge-rs/app/src-tauri/tauri.conf.json').version")
exe="NMFS_${version}_x64-setup.exe"
out=$(mktemp -d)
trap 'rm -r "$out"' EXIT
cp "bridge-rs/target/release/bundle/nsis/$exe" "$out"
cp "$notes" "$out/notes.md"
node -e '
  const [version, exe, sig, notes] = process.argv.slice(1)
  const read = (f) => require("fs").readFileSync(f, "utf8")
  const url = `https://github.com/AApoLLoo/LMU_Tel_Renewed/releases/download/v${version}/${exe}`
  console.log(JSON.stringify({ version, notes: read(notes), pub_date: new Date().toISOString(), platforms: { "windows-x86_64": { signature: read(sig), url } } }, null, 2))
' "$version" "$exe" "bridge-rs/target/release/bundle/nsis/$exe.sig" "$notes" > "$out/latest.json"

# One commit above main, without touching the files here.
export GIT_INDEX_FILE="$out/index"
git read-tree HEAD
for f in "$exe" latest.json notes.md; do
  git update-index --add --cacheinfo "100644,$(git hash-object -w --no-filters "$out/$f"),release/$f"
done
commit=$(git commit-tree "$(git write-tree)" -p HEAD -m "NMFS $version")
git push origin "$commit:refs/heads/publish/v$version"
