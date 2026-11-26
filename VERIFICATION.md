# Verification

Verified on macOS on 2026-11-27 against p0code main at `df657937f6df4322a6fc8288d7cb10c440128eef`.

Command: `KEEP=1 scripts/verify.sh` (exit 0). Fresh temporary clone with this plugin mounted as `plugins/sleep-guard`, registered in the server and copied/registered in web settings. The script used:

| Command | Result |
| --- | --- |
| `pnpm install --no-frozen-lockfile --ignore-scripts` | Passed |
| `pnpm --filter @p0code/sleep-guard run typecheck` | Passed |
| `pnpm --filter @p0code/sleep-guard run test` | Passed: 12 tests, 2 files |
| `pnpm exec vp run --filter p0 typecheck` | Passed (server package name read dynamically) |
| `pnpm exec vp run --filter @t3tools/web typecheck` | Passed, including SleepGuardPanel |

The host emits existing non-failing Effect schema-brand suggestions. The scaffold's script was updated to handle both exported/unexported registry arrays and the current server package name (`p0` rather than `t3`). `git diff --check` and `bash -n scripts/verify.sh` also passed.

Tests cover acquisition, idle grace/deadline and cancellation, battery/unknown power blocking and transitions, no duplicate live fake children, disable/unload cleanup (including actual plugin scope closure), bounded macOS lease renewal through long grace, display changes, failed helpers, Linux/unsupported status, persisted settings, failed-send status, all 102 packet bytes, custom/default count/interval/destination, invalid inputs and transport failure propagation. Spawners, clocks and UDP senders are fakes; real OS sleep inhibition and remote wake were not exercised.

No existing p0code checkout, worktree or plugins-shop entry was modified. Only temporary verification clones were wired for testing.
