# Contributing

Keep changes small, typed and readable. Do not use TypeScript `any`. Use pnpm (or the user's bb alias); do not commit node_modules, credentials or generated p0code checkouts.

Run `scripts/verify.sh` to mount this repository as `plugins/sleep-guard` in a fresh temporary p0code checkout and run plugin typechecking/tests plus server/web typechecks. `KEEP=1` retains the checkout for investigation. No development server is necessary.

Lifecycle changes need fake-clock/spawner tests for acquisition, idle release, power transitions, duplicate prevention, disable and unload. Network changes need byte-level packet checks and fake transport tests; automated tests must not wake real machines. Keep README and capability declarations accurate. Include commands/results in PRs and identify AI assistance when used.

Contributions are licensed under the repository's MIT license.
