# Security

Report vulnerabilities privately through the repository's GitHub security advisory reporting when available; otherwise contact a p0code organization maintainer privately. Do not publish secrets or exploitable details in an issue before coordination.

This plugin runs inside the p0code server with its OS user's rights. It spawns fixed helper commands without a shell and reads power-supply information. It can keep a machine powered longer than expected; battery and unknown-power use are denied by default. A hard server kill can leave a Linux inhibitor process running; macOS assertions have a 120-second lease.

Wake actions are available through the host's authenticated plugin RPC only. There are no plugin HTTP routes. Wake-on-LAN has no authentication or confidentiality: anyone on the network who knows a MAC can often send the same packet. Destination IPs and MACs are user-selected; do not grant access to untrusted callers. Inputs bound sends to ten packets with at most five seconds between them. A local send is not proof of target wake.

Settings are stored in the host's namespaced plugin storage. MAC/IP fields are not credentials but can reveal network structure. Status exposes no thread IDs, titles, messages or secrets. No third-party telemetry is sent. The server's plugin capabilities are declarations/gates, not an OS sandbox.
