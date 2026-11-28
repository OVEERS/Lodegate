# Lodegate

Lodegate is a desktop application for installing and managing Minecraft Java servers, configuring their settings, and making them reachable over a network. It can expose a server directly or route traffic through an frp relay that you operate.

Lodegate manages server processes on your computer; it does not host your Minecraft world for you. It does **not** provide a hosted relay, a public IP address, a VPN, or automatic NAT traversal. You are responsible for the computer, network, ports, and public endpoint used by your server.

## Contents

- [Choose how players connect](#choose-how-players-connect)
- [What Lodegate does](#what-lodegate-does)
- [Before you start](#before-you-start)
- [Option A: host directly from home](#option-a-host-directly-from-home)
- [Option B: use an frp relay](#option-b-use-an-frp-relay)
- [What address do I send to players?](#what-address-do-i-send-to-players)
- [Bedrock players](#bedrock-players)
- [Security and privacy](#security-and-privacy)
- [Troubleshooting](#troubleshooting)
- [Development](#development)

## Choose how players connect

| Method | What must be reachable from the internet? | Works behind CGNAT? |
| --- | --- | --- |
| Direct | The game server's computer/router and game port | Usually not |
| frp relay on your home network | The relay computer/router, control port, and relay game-port range | Usually not |
| frp relay on a public VPS | The VPS running Lodegate/frps; the game-server computer only makes an outbound connection | Yes |
| External VPN/overlay network | The VPN/overlay service and every player's compatible client | Depends on that service |

For direct hosting, the home connection needs a publicly reachable route to the server. A "white IP" usually means a public IPv4 address. It can be dynamic; a static IP is convenient but not required. DDNS can give a changing address a stable name.

An frp relay moves the public endpoint to the computer running `frps`. If that computer is at home, its home connection still needs to accept inbound traffic. If your ISP uses CGNAT or will not provide inbound access, run the relay on a public VPS instead. Lodegate does not supply or operate that VPS.

## What Lodegate does

- **Game servers:** create a server by selecting its software and Minecraft version. Lodegate downloads supported server files and can install a compatible Java runtime. Start/stop the server and use its live console in the server window.
- **Server management:** configure `server.properties`, launch settings, players/whitelist, worlds, backups, files, and supported mods/plugins from the server's tabs. Available tabs depend on the selected server software; plugin and mod compatibility is your responsibility.
- **Networking:** configure direct access or manage `frps`/`frpc` tunnels. Lodegate runs these processes on your computer; it does not rent infrastructure or keep them running after you close the app.
- **Bedrock bridge:** install and configure supported Geyser/Floodgate files for compatible server software. Bedrock connectivity requires UDP and must be tested separately.

## Before you start

1. Install Lodegate and create a server under **Game servers**. Choose the server software and Minecraft version your players need.
2. Start the server once, accept the EULA, and confirm it reaches `running`.
3. Keep the server's `server-ip` empty unless you have a specific reason to bind it to one interface. Set the intended local game port in `server.properties` (Java servers commonly use TCP `25565`).
4. For a public server, keep `online-mode=true` and enable the whitelist. Add only players you trust. `online-mode=false` permits username spoofing; a whitelist does not make offline mode secure.
5. Back up the world before changing networking or server settings.

The local address such as `192.168.0.76` is only reachable on your LAN. A remote friend cannot use it. The public address is different and may change when the router reconnects. A VPN can also change the address detected by Lodegate; turn it off while testing unless your VPN explicitly supports inbound port forwarding.

## Option A: host directly from home

This is the simplest route when your ISP gives your router a public, inbound-reachable address.

### 1. Reserve the server computer's LAN address

In the router's DHCP/LAN settings, reserve an address for the computer running the Minecraft server, for example `192.168.0.76`. This prevents the router's port-forward rule from pointing at the wrong device after a reboot.

### 2. Allow the game port through Windows Firewall

Allow inbound **TCP** on the server's configured Java port (usually `25565`) for the appropriate Windows network profile. Do not disable the firewall. If Windows asks whether to allow Java, allow it only on the network profile you use and only if you intend to host publicly.

### 3. Forward the port in the router

Create a port-forward rule:

- Protocol: **TCP**
- External/WAN port: the chosen game port, for example `25565`
- Internal/LAN address: the reserved address of the server computer
- Internal port: the same game port

Router menus use different names ("Port Forwarding", "Virtual Server", or "NAT"). Do not expose remote administration or unrelated ports.

In Lodegate's **Tunnels → Direct access** section, enter the game port. UPnP can request a mapping after you confirm the warning, but manual forwarding is more predictable. Lodegate removes its UPnP mapping on normal exit; after a crash it should expire automatically. UPnP does not bypass CGNAT or the Windows Firewall.

Use **Get public IP** to see the address detected for this computer. Use **Test externally** only after consenting to send that IP and port to mcstatus.io. A positive result is useful, but a friend testing from a different internet connection is the best end-to-end check. A test from inside the same Wi-Fi may fail because some routers do not support NAT loopback.

Send players the public address and port, for example `203.0.113.20:25565`. Replace this documentation-only example with the current address shown by Lodegate. If the IP changes, send the new one or configure DDNS.

## Option B: use an frp relay

frp creates an outbound client connection (`frpc`) to a relay process (`frps`). Players connect to a public port on the relay, which forwards traffic to the local game server. Lodegate downloads supported frp binaries from the official release and verifies the archive checksum.

You need a Windows x64/ARM64 computer that can run the Lodegate desktop app and stay online while players use the server:

- **Home relay:** the router must have a public, inbound-reachable address. Configure port forwarding as below.
- **VPS relay:** run Lodegate on a supported Windows desktop environment on the VPS. Open the required ports in both the hosting provider's network firewall and the VPS operating-system firewall. The game-server computer can be behind CGNAT because its `frpc` connection is outbound.

The current relay workflow is managed by the Lodegate desktop app. It is not a hosted service, and a separate unattended Linux `frps` deployment is not supported.

### 1. Prepare the relay network

If `frps` runs behind a home router:

1. Reserve a LAN address for the relay computer.
2. In **Tunnels → Relay**, choose a control port (default `7000`) and a game-port range (default `25000–25100`).
3. Forward the control port as **TCP** to the relay computer.
4. Forward the full configured game-port range as **TCP** to the relay computer. If using a UDP invitation for Geyser/Bedrock, also forward that range as **UDP**.
5. Add matching inbound Windows Firewall rules for those ports. Allow only the configured range and protocols.

For a VPS, apply the equivalent provider-firewall and operating-system-firewall rules. Do not forward ports on the game-server computer's router for the relay workflow unless that computer also hosts `frps`.

### 2. Start the relay and create an invitation

1. Open **Tunnels → Relay** and start the relay. Keep Lodegate open; closing the app stops its relay processes.
2. Fill in **Relay address for frpc**. Lodegate tries to detect and fill in the computer's LAN IPv4 address; edit it if the wrong adapter was selected. This is where the tunnel client (`frpc`) connects to `frps`:
   - If `frps` and `frpc` run on the same computer, use `127.0.0.1` or that computer's LAN address.
   - If they are on different computers, use the relay's reachable IP or hostname.
3. Fill in **Public address for players**. This is the public IP or DNS name that players will use:
   - For a relay at home, use the router's current public IP or DDNS name.
   - For a VPS, use the VPS's public IP or domain.
   - Use **Use this PC's public IP** to detect the current computer's public address, then edit it if the relay is hosted elsewhere.
   - A custom domain must be one you control and its DNS records must resolve exclusively to the relay computer's current public IP. Lodegate verifies this when creating an invite. Register a domain or use a DDNS provider; entering a label such as `hypixel` cannot create or claim that name. If the check fails, update DNS, wait for propagation, and make sure a VPN is not changing the detected public IP.
4. Choose **TCP** for a Java Minecraft server and create the invite. Use TCP + UDP only for a configured Bedrock/Geyser path.
5. Save the `.lodegate-invite` file. It contains authentication secrets for `frpc`; treat it like a password.

The list shows two different routes:

- **Players connect to** `public-address:game-port` — send this address to players.
- **frpc connects to** `relay-address:control-port` — this is for the computer importing the invite, not for players.

Do not send the invitation file to players. Send it only to the trusted computer/operator that will run `frpc`. If the game server and relay are on the same PC, import it there.

### 3. Connect the game server to the relay

1. On the computer that runs the Minecraft server, open **Tunnels → Connect**.
2. Import the invite file.
3. Select the installed server to bind the tunnel to it. The server must be running; Lodegate checks the selected server and local port. Alternatively choose manual mode and enter the local TCP port.
4. Start the connection. Keep both the Minecraft server and the frpc connection running.
5. In **Game servers**, the server header displays the player-facing address when the tunnel is connected.
6. Send the exact `host:port` shown in the invite list or server header to players. The public port from the invite usually differs from the local Minecraft port; for example, players may use `host:25000` while frpc forwards to local `127.0.0.1:25565`.

Relay invites are held in memory while `frps` is running. Stopping or restarting the relay invalidates its active invitations; start it again and create a new invite. If the public IP changes, create a fresh invite with the updated player-facing address and import it on the `frpc` computer, or use DDNS. A DDNS name avoids repeatedly sharing a changed IP.

## What address do I send to players?

- **Direct:** the current public IP or DDNS name plus the forwarded Minecraft TCP port, e.g. `host:25565`.
- **Through frp:** the **Public address for players** plus the remote port allocated to that invite, e.g. `host:25000`. Use the exact value shown by Lodegate.
- **Never send:** the LAN address (`192.168.x.x`, `10.x.x.x`, etc.) to an internet player, or the `.lodegate-invite` file to players.

If the relay itself is on your home network, the player-facing public address usually resolves to your home router's public IP. If the relay is on a VPS, it is the VPS address. The `frpc` relay address can be a private LAN address in a same-network setup; that does not make it the address players use.

## Bedrock players

Bedrock clients require a UDP path. For Java servers, install/configure Geyser in **Tunnels → Bedrock / Geyser**, then create a TCP + UDP invite. The invite's public port is shared, but local Java TCP and Geyser UDP ports may differ. Forward and allow UDP on the relay for the configured game-port range. Bedrock/Geyser and the UDP relay path should be tested separately; a successful Java TCP connection does not verify Bedrock.

## Security and privacy

- A public server is reachable by internet users. Keep Minecraft and server software updated, use `online-mode=true`, a whitelist, strong operator-account hygiene, and regular backups.
- Opening a port exposes that service to unsolicited traffic. Forward only the required port/protocol; do not disable Windows Firewall or expose router administration.
- A home-hosted public endpoint reveals the home connection's public IP. A VPS can keep the home IP out of the player-facing address, though the game host still trusts the relay operator.
- Invite files contain credentials. Store them securely, share only with the intended server operator, and revoke invites that should no longer work.
- Logs can contain IP addresses, ports, file paths, and other diagnostic details. Review them before sharing. The tunnel page lets you copy logs or save them to a location you choose; the application does not rely on writing logs into its installation directory.
- Port testing sends the selected IP and port to the named external status service only after consent. Opening a server connection card or requesting the public IP contacts the IP lookup service shown in the UI.

## Troubleshooting

- **Friend cannot connect directly:** verify the server is running, `server-port` matches the forwarded port, Windows Firewall allows inbound TCP, the router forwards to the current reserved LAN address, and the router WAN address is genuinely public. Check with VPN disabled. CGNAT/double NAT may prevent inbound access.
- **Relay says running but invite cannot connect:** confirm `frps` is still running, the relay control port is reachable, the invitation was created after the latest relay start, and the invite file is current.
- **frpc connects, but players cannot join:** use the player-facing address and the invite's allocated port, not the LAN address, control port, or local Minecraft port. Confirm the full game-port range is forwarded and allowed in both firewalls.
- **It worked, then stopped after a reboot:** the public IP may have changed, relay invitations are in-memory and need to be recreated after a relay restart, or the router's LAN address changed. Use DHCP reservations and DDNS where appropriate.
- **Port test reports offline:** check that you consented to the right external port, the game server/relay is listening, and router/firewall rules match. The check is not a substitute for testing from a different network.
- **Logs:** expand **frp diagnostic output**, then use **Copy logs** or **Save logs**. Saving opens a file picker; choose a writable location.

## Development

Requirements: a supported Node.js version and npm.

```bash
npm install
npm run dev
npm run typecheck
npm run build
```

Platform packages can be built with `npm run build:win`, `npm run build:mac`, or `npm run build:linux`. frp relay support depends on an official binary being available for the current OS and CPU architecture.
