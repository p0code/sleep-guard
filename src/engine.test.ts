import { expect, describe, it, assert } from "@effect/vitest";
import { defaults, KeepAwake, type Spawner } from "./engine.ts";
import { magicPacket, sendWake } from "./wol.ts";
function fixture(platform = "darwin") {
  let now = 0;
  const children: Array<{ live: boolean; killed: number; command: string; args: string[] }> = [];
  const spawn: Spawner = (command, args) => {
    const child = { live: true, killed: 0, command, args };
    children.push(child);
    return {
      alive: () => child.live,
      error: () => null,
      kill: () => {
        child.live = false;
        child.killed++;
      },
    };
  };
  return {
    engine: new KeepAwake(platform, spawn, () => now),
    children,
    advance: (ms: number) => {
      now += ms;
    },
  };
}
describe("keep awake lifecycle with fake clock and spawner", () => {
  it("acquires once, retains during grace and releases at deadline", () => {
    const f = fixture();
    assert.equal(f.engine.update(defaults, 0, "ac").text, "Assertion not held: Idle");
    assert.equal(f.engine.update(defaults, 2, "ac").text, "Assertion held: 2 active threads");
    f.engine.update(defaults, 1, "ac");
    assert.lengthOf(f.children, 1);
    assert.deepEqual(f.children[0]?.args, ["-ims", "-t", "120"]);
    assert.equal(f.engine.update(defaults, 0, "ac").reason, "Idle; grace period");
    f.advance(59999);
    assert.isTrue(f.engine.update(defaults, 0, "ac").assertionHeld);
    f.advance(1);
    const status = f.engine.update(defaults, 0, "ac");
    assert.equal(status.text, "Assertion not held: Idle; grace expired");
    assert.equal(status.lastRelease, "1970-01-01T00:01:00.000Z");
    assert.equal(f.children[0]?.killed, 1);
  });
  it("new activity cancels idle grace", () => {
    const f = fixture();
    f.engine.update(defaults, 1, "ac");
    f.engine.update(defaults, 0, "ac");
    f.advance(50000);
    f.engine.update(defaults, 1, "ac");
    f.advance(50000);
    assert.isTrue(f.engine.update(defaults, 1, "ac").assertionHeld);
    assert.lengthOf(f.children, 1);
  });
  it("blocks battery and unknown power, releases immediately on transition", () => {
    const f = fixture();
    assert.include(f.engine.update(defaults, 1, "battery").reason, "On battery");
    assert.include(f.engine.update(defaults, 1, "unknown").reason, "unknown");
    assert.lengthOf(f.children, 0);
    f.engine.update(defaults, 1, "ac");
    f.engine.update(defaults, 1, "battery");
    assert.equal(f.children[0]?.killed, 1);
    assert.isTrue(
      f.engine.update({ ...defaults, allowOnBattery: true }, 1, "battery").assertionHeld,
    );
  });
  it("kills on disable and unload, never reacquires after unload", () => {
    const f = fixture();
    f.engine.update(defaults, 1, "ac");
    assert.equal(
      f.engine.update({ ...defaults, enabled: false }, 1, "ac").text,
      "Assertion not held: Disabled",
    );
    f.engine.update(defaults, 1, "ac");
    f.engine.stop();
    f.engine.stop();
    assert.equal(f.children[1]?.killed, 1);
    assert.equal(f.engine.update(defaults, 1, "ac").reason, "Unloaded");
    assert.lengthOf(f.children, 2);
  });
  it("renews expired macOS leases, and changes display flags without duplicate live children", () => {
    const f = fixture();
    f.engine.update(defaults, 1, "ac");
    if (f.children[0]) f.children[0].live = false;
    f.engine.update(defaults, 1, "ac");
    assert.lengthOf(f.children, 2);
    f.engine.update({ ...defaults, keepDisplayAwake: true }, 1, "ac");
    assert.deepEqual(f.children[2]?.args, ["-dims", "-t", "120"]);
    assert.equal(f.children.filter((c) => c.live).length, 1);
  });
  it("renews a bounded lease during grace without extending the grace deadline", () => {
    const f = fixture();
    const settings = { ...defaults, graceSeconds: 300 };
    f.engine.update(settings, 1, "ac");
    f.engine.update(settings, 0, "ac");
    f.advance(120000);
    if (f.children[0]) f.children[0].live = false;
    assert.isTrue(f.engine.update(settings, 0, "ac").assertionHeld);
    assert.lengthOf(f.children, 2);
    f.advance(180000);
    assert.isFalse(f.engine.update(settings, 0, "ac").assertionHeld);
  });
  it("reports a failed helper without claiming an assertion is held", () => {
    const engine = new KeepAwake(
      "darwin",
      () => ({ alive: () => false, error: () => "missing helper", kill: () => {} }),
      () => 0,
    );
    engine.update(defaults, 1, "ac");
    const status = engine.update(defaults, 1, "ac");
    assert.isFalse(status.assertionHeld);
    assert.equal(status.text, "Assertion not held: Assertion failed: missing helper");
  });
  it("uses Linux inhibitor and reports unsupported systems", () => {
    const f = fixture("linux");
    f.engine.update(defaults, 1, "ac");
    assert.equal(f.children[0]?.command, "systemd-inhibit");
    assert.deepEqual(f.children[0]?.args, [
      "--what=idle:sleep",
      "--who=p0code",
      "--why=agent task running",
      "sleep",
      "infinity",
    ]);
    const other = fixture("win32");
    assert.equal(
      other.engine.update(defaults, 1, "ac").text,
      "Assertion not held: Unsupported platform: win32",
    );
    assert.lengthOf(other.children, 0);
  });
});
describe("Wake-on-LAN", () => {
  it("builds all 102 standard magic-packet bytes", () => {
    const packet = magicPacket("01:23:45:67:89:ab");
    assert.equal(packet.length, 102);
    assert.deepEqual([...packet.subarray(0, 6)], [255, 255, 255, 255, 255, 255]);
    for (let i = 0; i < 16; i++)
      assert.equal(packet.subarray(6 + i * 6, 12 + i * 6).toString("hex"), "0123456789ab");
    assert.deepEqual(magicPacket("01-23-45-67-89-AB"), packet);
    assert.throws(() => magicPacket("oops"));
  });
  it("respects count, interval, address and port; defaults to three on UDP 9", async () => {
    const events: string[] = [];
    const send = async (packet: Buffer, address: string, port: number) => {
      events.push(`send:${packet.length}:${address}:${port}`);
    };
    const wait = async (ms: number) => {
      events.push(`wait:${ms}`);
    };
    await sendWake(
      {
        macAddress: "01:23:45:67:89:ab",
        broadcastAddress: "192.168.1.255",
        port: 7,
        count: 2,
        intervalMs: 25,
      },
      send,
      wait,
    );
    assert.deepEqual(events, ["send:102:192.168.1.255:7", "wait:25", "send:102:192.168.1.255:7"]);
    events.length = 0;
    await sendWake({ macAddress: "01:23:45:67:89:ab" }, send, wait);
    assert.lengthOf(
      events.filter((e) => e.startsWith("send:102:255.255.255.255:9")),
      3,
    );
  });
  it("rejects unbounded sends and propagates transport failures", async () => {
    let sends = 0;
    const send = async () => {
      sends++;
    };
    for (const input of [
      { count: 11 },
      { count: 0 },
      { port: 0 },
      { intervalMs: -1 },
      { broadcastAddress: "host.example" },
    ]) {
      await expect(sendWake({ macAddress: "01:23:45:67:89:ab", ...input }, send)).rejects.toThrow();
    }
    assert.equal(sends, 0);
    await expect(
      sendWake({ macAddress: "01:23:45:67:89:ab" }, async () => {
        throw new Error("no route");
      }),
    ).rejects.toThrow("no route");
  });
});
