# Sleep Guard for p0code

Keep the machine running the p0code server awake while any listed thread is **working or waiting**, then release its assertion after an idle grace period (60 seconds by default). Includes an authenticated plugin action for sending Wake-on-LAN packets from that server. Public, MIT, plugin API v1.

## Wake-on-LAN cannot wake this same machine

**A sleeping Mac cannot run this plugin to wake itself.** Install and enable Sleep Guard on another always-on machine on the same L2 network as the target: another linked computer, a Raspberry Pi, or a VPS with a tunnel that actually carries LAN broadcasts. An ordinary routed VPN alone usually does not forward broadcasts. Select that machine's environment before sending. Nothing here queues a wake action on a sleeping host.

Enable macOS **Wake for network access**. The target must be sleeping, not shut down, and usually connected by Ethernet or hardware with WoWLAN support. Network settings, hardware, lid state and OS policies may prevent wake. A successful UDP send means the local OS accepted packets, **not** that the Mac received them or woke. No wake confirmation or discovery is performed.

## Platforms and assertion lifetime

| Platform | Keep awake | Display | Power detection |
| --- | --- | --- | --- |
| macOS | `/usr/bin/caffeinate -ims -t 120` | Adds `d` only when requested | `pmset -g batt` |
| Linux with systemd | `systemd-inhibit --what=idle:sleep --who=p0code --why='agent task running' sleep infinity` | Not supported; status explains | `/sys/class/power_supply` |
| Other | No-op; explicit unsupported status | No | Unknown |

One child per plugin instance; no duplicate live assertion children. Activity changes trigger reconciliation, and a one-second poll handles power changes, grace expiry, missed events and helper exits. macOS assertions expire after 120 seconds and are reacquired on the next poll while work or an existing idle grace is still eligible. This allows a polling-sized gap at renewal but bounds an orphan assertion after an abrupt server crash. Disable, unload, battery transition, and idle grace expiry terminate the child immediately. Linux releases its inhibitor on normal child termination; an ungraceful server kill can leave its helper behind (terminate that `systemd-inhibit` process manually). No privileged service or launch agent is installed. Sleep assertions cannot override forced sleep, shutdown, thermal protection or all lid-close policies.

Battery use is **off by default**. Unknown power sources also block acquisition, including Linux desktops that expose no power-supply information. Explicitly allow battery/unknown power on an always-on desktop if needed. Waiting for user input counts as active because the host activity API includes waiting threads. Mode filtering is not implemented. The optional display setting applies only on macOS.

The panel shows keep-awake enabled, allow on battery, display, grace, active-thread count, assertion state/reason, last release, configured wake target and last-send result. Settings persist in plugin storage. Last release/send are session-local. The host's main plugin toggle unloads everything; the panel toggle disables only assertions, leaving wake/status usable.

## Install / mount

Use a p0code checkout with plugin API v1 and `agentActivity.activeThreadIds`. This repository is not yet listed in plugins-shop.

```sh
git submodule add https://github.com/p0code/sleep-guard plugins/sleep-guard
```

Add `"@p0code/sleep-guard": "workspace:*"` to dependencies in both `apps/server/package.json` and `apps/web/package.json`. In `apps/server/src/plugins/registry.ts`, import `sleepGuardPlugin` from `@p0code/sleep-guard` and append it to `bundledPlugins`.

Copy `web/SleepGuardPanel.tsx` to `apps/web/src/components/settings/`. In `PluginsSettings.tsx`, import `SLEEP_GUARD_PLUGIN_ID` from `@p0code/sleep-guard/actions`, import `{ SleepGuardDisclosure, SleepGuardPanel }` from `./SleepGuardPanel`, and add this entry inside `PLUGIN_PANELS`:

```tsx
[SLEEP_GUARD_PLUGIN_ID]: { Disclosure: SleepGuardDisclosure, Panel: SleepGuardPanel },
```

Run `pnpm install`, rebuild p0code with its normal build command, and enable Sleep Guard in Settings → Plugins. `scripts/verify.sh` automates this wiring **only in a temporary checkout**, then runs plugin tests and plugin/server/web typechecks. It does not change your p0code checkout. Set `P0CODE_REPO`, `P0CODE_REF` or `KEEP=1` to select a source/ref or retain the temporary directory. `SKIP_WEB=1` skips web typechecking.

## Actions

Invoke through the host's authenticated plugin RPC with `pluginId: "sleep-guard"`, action and input. No HTTP route is exposed.

- `status`, `{}`: current settings (including configured MAC/broadcast), assertion/reason/count/power, last release, last send success/failure and actual last target.
- `configure`: full settings object: `{ enabled: true, allowOnBattery: false, graceSeconds: 60, keepDisplayAwake: false, macAddress: "aa:bb:cc:dd:ee:ff", broadcastAddress: "192.168.1.255" }`. Grace is an integer 0–3600 seconds. Saves the wake target without transmitting anything.
- `wake`: `{ macAddress, broadcastAddress?, port?, count?, intervalMs? }`. Broadcast defaults to `255.255.255.255`, port to UDP 9, count to 3 and interval to 100 ms. Port is 1–65535, count 1–10, interval 0–5000 ms. Requires a literal IPv4 address and a six-octet MAC with colons or hyphens. Builds exactly 102 bytes: six `FF` bytes followed by sixteen copies of the six MAC bytes. Uses a bound UDP4 socket with broadcast enabled, closes it after each send, and bounds each send to three seconds. Failed attempts appear in status; no SecureOn password is supported. Explicit wake input overrides the saved target for that invocation.

## Capabilities and security

| Capability | Plain meaning |
| --- | --- |
| `process:spawn` | Runs fixed OS assertion/power helpers as the server user; no shell interpolation. |
| `orchestration:read-activity` | Counts working/waiting threads; no prompt or transcript reads. |
| `network:outbound` | Sends unencrypted UDP magic packets to user-selected IPv4 destinations. |
| `agent:instructions` | Asks agents to check status before long runs and explains the remote wake constraint. |

No `http:routes` capability is requested because all actions use the host's authenticated plugin RPC. No external web service is contacted. Plugins execute inside the server process with its user's rights; capabilities are not a process sandbox. See [SECURITY.md](SECURITY.md).

An app-side per-turn hook is not needed for ordinary work/wait activity. It could acquire an assertion before an initial activity event, remove the one-second renewal/reconciliation gap, or distinguish individual tools/modes; those require additional app lifecycle guarantees. It cannot let a sleeping Mac execute code or wake itself.

## Development

```sh
scripts/verify.sh
```

Tests use fake spawners, clocks and UDP transports, so they never hold real assertions or wake hardware. See [CONTRIBUTING.md](CONTRIBUTING.md). Based on [p0code/plugin-template](https://github.com/p0code/plugin-template). Implemented with OpenAI Codex. [MIT](LICENSE).
