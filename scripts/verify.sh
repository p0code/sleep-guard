#!/usr/bin/env bash
# Proves the Sleep Guard builds against a real p0code checkout:
# clone p0code, mount this repo as plugins/sleep-guard, wire it into the server and web app,
# install, then typecheck and test. The clone is deleted afterwards unless KEEP=1.
#
#   scripts/verify.sh            # against p0code main
#   P0CODE_REF=some-branch scripts/verify.sh
#   SKIP_WEB=1 scripts/verify.sh # skip the (slow) web app typecheck
set -euo pipefail

TEMPLATE_DIR="$(cd "$(dirname "$0")/.." && pwd)"
P0CODE_REPO="${P0CODE_REPO:-https://github.com/p0code/p0code}"
P0CODE_REF="${P0CODE_REF:-main}"
WORK="$(mktemp -d)"
if [ "${KEEP:-0}" != "1" ]; then trap 'rm -rf "$WORK"' EXIT; fi
P0="$WORK/p0code"

step() { printf '\n==> %s\n' "$*"; }

step "Clone $P0CODE_REPO@$P0CODE_REF into $P0"
git clone --quiet --depth 1 --branch "$P0CODE_REF" --recurse-submodules --shallow-submodules \
  "$P0CODE_REPO" "$P0"

step "Mount the Sleep Guard at plugins/sleep-guard"
mkdir -p "$P0/plugins/sleep-guard"
tar -C "$TEMPLATE_DIR" --exclude=.git --exclude=node_modules -cf - . | tar -C "$P0/plugins/sleep-guard" -xf -

step "Wire it: workspace dependency, server registry, settings panel"
cd "$P0"
node -e '
  const fs = require("node:fs");
  for (const file of ["apps/server/package.json", "apps/web/package.json"]) {
    const pkg = JSON.parse(fs.readFileSync(file, "utf8"));
    pkg.dependencies["@p0code/sleep-guard"] = "workspace:*";
    fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + "\n");
  }
'
REGISTRY=apps/server/src/plugins/registry.ts
sed -i.bak '1i\
import { sleepGuardPlugin } from "@p0code/sleep-guard";
' "$REGISTRY"
sed -i.bak 's/^\(export \)\{0,1\}const bundledPlugins = \[\(.*\)\];/\1const bundledPlugins = [\2, sleepGuardPlugin];/' "$REGISTRY"
grep -q 'sleepGuardPlugin\];' "$REGISTRY" || { echo "Could not add sleepGuardPlugin to $REGISTRY" >&2; exit 1; }

SETTINGS=apps/web/src/components/settings/PluginsSettings.tsx
cp plugins/sleep-guard/web/SleepGuardPanel.tsx apps/web/src/components/settings/SleepGuardPanel.tsx
sed -i.bak '1i\
import { SLEEP_GUARD_PLUGIN_ID } from "@p0code/sleep-guard/actions";\
import { SleepGuardDisclosure, SleepGuardPanel } from "./SleepGuardPanel";
' "$SETTINGS"
sed -i.bak 's/^const PLUGIN_PANELS: Readonly<Record<string, PluginPanel>> = {$/&\
  [SLEEP_GUARD_PLUGIN_ID]: { Disclosure: SleepGuardDisclosure, Panel: SleepGuardPanel },/' "$SETTINGS"
grep -q 'SLEEP_GUARD_PLUGIN_ID\]:' "$SETTINGS" || { echo "Could not add the panel to $SETTINGS" >&2; exit 1; }
rm -f "$REGISTRY.bak" "$SETTINGS.bak"
git --no-pager diff --stat

step "pnpm install"
pnpm install --no-frozen-lockfile --ignore-scripts

step "Plugin typecheck + tests"
pnpm --filter @p0code/sleep-guard run typecheck
pnpm --filter @p0code/sleep-guard run test

step "Server typecheck (registry imports the plugin)"
SERVER_PACKAGE="$(node -p 'require("./apps/server/package.json").name')"
pnpm exec vp run --filter "$SERVER_PACKAGE" typecheck

if [ "${SKIP_WEB:-0}" != "1" ]; then
  step "Web typecheck (settings panel)"
  pnpm exec vp run --filter @t3tools/web typecheck
fi

step "OK: the Sleep Guard builds and passes inside p0code@$P0CODE_REF"
