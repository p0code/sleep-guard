// @effect-diagnostics globalDate:off -- Pure engine formats an injected millisecond clock for status.
export interface Settings {
  enabled: boolean;
  allowOnBattery: boolean;
  graceSeconds: number;
  keepDisplayAwake: boolean;
  macAddress: string;
  broadcastAddress: string;
}
export const defaults: Settings = {
  enabled: true,
  allowOnBattery: false,
  graceSeconds: 60,
  keepDisplayAwake: false,
  macAddress: "",
  broadcastAddress: "255.255.255.255",
};
export type Power = "ac" | "battery" | "unknown";
export interface Child {
  alive(): boolean;
  error(): string | null;
  kill(): void;
}
export type Spawner = (command: string, args: string[]) => Child;

/** All transitions are synchronous; the host serializes settings and activity refreshes. */
export class KeepAwake {
  private child: Child | null = null;
  private idleSince: number | null = null;
  private display = false;
  private stopped = false;
  lastRelease: string | null = null;
  private platform: string;
  private spawn: Spawner;
  private now: () => number;
  constructor(platform: string, spawn: Spawner, now = Date.now) {
    this.platform = platform;
    this.spawn = spawn;
    this.now = now;
  }
  release() {
    if (this.child) {
      this.child.kill();
      this.child = null;
      this.lastRelease = new Date(this.now()).toISOString();
    }
  }
  stop() {
    this.stopped = true;
    this.release();
  }
  update(settings: Settings, activeThreads: number, power: Power) {
    const now = this.now();
    if (activeThreads > 0) this.idleSince = null;
    else this.idleSince ??= now;
    let reason = `${activeThreads} active threads`;
    const supported = this.platform === "darwin" || this.platform === "linux";
    const blocked = this.stopped
      ? "Unloaded"
      : !settings.enabled
        ? "Disabled"
        : !supported
          ? `Unsupported platform: ${this.platform}`
          : !settings.allowOnBattery && power !== "ac"
            ? power === "battery"
              ? "On battery; battery use disabled"
              : "Power source unknown; battery use disabled"
            : null;
    const grace =
      activeThreads === 0 && now - (this.idleSince ?? now) < settings.graceSeconds * 1000;
    if (blocked || (activeThreads === 0 && !grace)) {
      this.release();
      reason = blocked ?? "Idle; grace expired";
    } else {
      let renewing = false;
      if (this.child && !this.child.alive()) {
        renewing = true;
        const error = this.child.error();
        this.release();
        if (error) return this.status(activeThreads, power, `Assertion failed: ${error}`);
      }
      if (this.child && this.display !== settings.keepDisplayAwake) this.release();
      // Grace retains an existing assertion, never acquires one at idle startup.
      if (!this.child && (activeThreads > 0 || (renewing && grace))) {
        this.display = settings.keepDisplayAwake;
        this.child =
          this.platform === "darwin"
            ? this.spawn("/usr/bin/caffeinate", [
                settings.keepDisplayAwake ? "-dims" : "-ims",
                "-t",
                "120",
              ])
            : this.spawn("systemd-inhibit", [
                "--what=idle:sleep",
                "--who=p0code",
                "--why=agent task running",
                "sleep",
                "infinity",
              ]);
      }
      if (activeThreads === 0) reason = this.child ? "Idle; grace period" : "Idle";
      if (this.platform === "linux" && settings.keepDisplayAwake)
        reason += "; display inhibition unavailable";
    }
    return this.status(activeThreads, power, reason);
  }
  private status(activeThreads: number, power: Power, reason: string) {
    const assertionHeld = this.child !== null && this.child.alive();
    return {
      assertionHeld,
      activeThreads,
      power,
      reason,
      lastRelease: this.lastRelease,
      text: `${assertionHeld ? "Assertion held" : "Assertion not held"}: ${reason}`,
    };
  }
}
