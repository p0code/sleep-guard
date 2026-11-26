// @effect-diagnostics globalTimers:off -- UDP callback boundary has native socket deadlines; tests inject the interval clock.
import { createSocket } from "node:dgram";
import { isIPv4 } from "node:net";
export interface WakeInput {
  macAddress: string;
  broadcastAddress?: string;
  port?: number;
  count?: number;
  intervalMs?: number;
}
export function magicPacket(macAddress: string): Buffer {
  if (
    !/^([\da-f]{2}:){5}[\da-f]{2}$/i.test(macAddress) &&
    !/^([\da-f]{2}-){5}[\da-f]{2}$/i.test(macAddress)
  )
    throw new Error("Use six MAC octets separated by colons or hyphens.");
  const mac = Buffer.from(macAddress.replace(/[:-]/g, ""), "hex");
  return Buffer.concat([Buffer.alloc(6, 255), ...Array.from({ length: 16 }, () => mac)]);
}
export async function sendWake(
  input: WakeInput,
  send = udpSend,
  wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
) {
  const packet = magicPacket(input.macAddress);
  const address = input.broadcastAddress ?? "255.255.255.255";
  const port = input.port ?? 9,
    count = input.count ?? 3,
    interval = input.intervalMs ?? 100;
  if (!isIPv4(address)) throw new Error("Broadcast address must be IPv4.");
  if (
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535 ||
    !Number.isInteger(count) ||
    count < 1 ||
    count > 10 ||
    !Number.isInteger(interval) ||
    interval < 0 ||
    interval > 5000
  )
    throw new Error("Invalid port, count (1–10), or interval (0–5000 ms).");
  for (let i = 0; i < count; i++) {
    if (i) await wait(interval);
    await send(packet, address, port);
  }
  return { sent: count, address, port };
}
function udpSend(packet: Buffer, address: string, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = createSocket("udp4");
    let done = false;
    const timer = setTimeout(() => finish(new Error("UDP send timed out.")), 3000);
    function finish(error?: Error | null) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        socket.close();
      } catch {
        /* A failed bind may already have closed it. */
      }
      if (error) reject(error);
      else resolve();
    }
    socket.once("error", finish);
    socket.bind(0, () => {
      if (done) return;
      try {
        socket.setBroadcast(true);
        socket.send(packet, port, address, finish);
      } catch (cause) {
        finish(cause instanceof Error ? cause : new Error(String(cause)));
      }
    });
  });
}
