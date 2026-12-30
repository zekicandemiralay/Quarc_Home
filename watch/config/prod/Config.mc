// The Quarc Home service (QuarcNet/Quarc_Home), reached over Tailscale. No
// secrets here: this file is committed. The watch requires HTTPS, so the
// service must sit behind the Tailscale certificate (e.g. `tailscale serve`
// in front of port 4100). Set this to match how you serve it.
module Config {
    const SERVER_URL = "https://quarcnet0.tail84500c.ts.net";
}
