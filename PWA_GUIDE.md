# Installing and using Medora

Open the site in a browser and sign in. The manifest declares standalone display and regular and maskable icons at 192 and 512 pixels. The iPhone home-screen icon is 180 pixels.

- On Android, open the HTTPS site in Chrome. Use the browser’s Install app or Add to Home screen action when available.
- On iPhone, open the HTTPS site in Safari, use Share, select Add to Home Screen, enable Open as Web App where offered, and confirm Add. [Apple’s iPhone guide](https://support.apple.com/guide/iphone/turn-a-website-into-an-app-iph42ab2f3a7/ios)
- Desktop localhost is a secure development context. On a phone, a plain HTTP private-network address supports testing online pages. Service workers and browser install promotion require a secure context. Use a phone-trusted HTTPS certificate and configure the exact HTTPS origin for an installation trial. [MDN installation requirements](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable)

## Private local network

On the Mac, leave MongoDB bound to loopback. Stop the existing Next.js process in its terminal before reusing port 3000. Run these commands from the project root.

```sh
LAN_IP="$(ipconfig getifaddr en0)"
APP_ORIGIN="http://${LAN_IP}:3000" npm run dev -- --hostname 0.0.0.0 --port 3000
```

Use the active Wi-Fi interface in place of en0 if needed. Connect the phone to the same trusted Wi-Fi and open the printed network address on port 3000. For development, browse using that same host on the Mac as well so authenticated writes use the configured origin. End the network listener when finished. The local-only launch command is in README.

## Offline practice

1. Start an untimed session online on a trusted device. Open Question palette on small screens, then choose Save for offline practice. Wait for the saved confirmation.
2. Open Downloads → Open saved practice, or open the installed app while offline. Select the downloaded session. Responses wait in IndexedDB. The original question images remain on this device.
3. Reopen the workspace online and sign in to the same account to synchronise. The first accepted response remains authoritative. End an active scored exam before requesting answer feedback.
4. Sign out to clear downloaded packs and pending writes from this browser. Sign in to a different account to clear the previous account’s material. Device storage eviction or clearing site data removes local materials.

The service worker uses a small allowlist for the offline shell, script and logo. Authenticated pages, API traffic, answer keys, solution assets and administrative data stay out of its cache. An available worker update offers a reload action. Timed examinations require a live server for saving and scoring.

Browser-emulated mobile checks cover Chromium and WebKit. Physical installation, standalone relaunch, storage eviction and background suspension on an actual phone require a device trial.
