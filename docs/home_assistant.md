# Home Assistant

This page covers two separate Home Assistant tasks:

- installing VacMITM as a Home Assistant app
- connecting or repointing Home Assistant's Roborock integration to a local stack that is already running

## Install VacMITM As A Home Assistant App

Home Assistant used to call apps "add-ons". This one has the server, the dashboard with the map and the setup guide in it, like the Windows installer.

> [!WARNING]
> This is a beta. It was tested with a pretend vacuum on an ordinary computer, not with a real vacuum, a Raspberry Pi or a Home Assistant Green.

1. In Home Assistant, open **Settings**, then **Apps**, then **Install app**.
2. Open the menu at the top right, choose **Repositories**, then **Add**, and paste `https://github.com/carefulcobbler999/VacMITM`.
3. Find **VacMITM** in the list and choose **Install**. Home Assistant builds it on your device, so this takes a few minutes, or longer on a small one.
4. Open its **Documentation** tab and follow the steps there. You can also [read them here](https://github.com/carefulcobbler999/VacMITM/blob/main/home_assistant_addon/DOCS.md).

Before you start, look your vacuum up in [Tested Vacuums](tested_vacuums.md). Vacuums differ in whose certificate they accept. The app picks one by your vacuum's model, and you can change it.

The app always runs its own MQTT broker and ends TLS itself, on ports `555` and `8881`. It doesn't include live video from the vacuum's camera, and it doesn't change Home Assistant's own Roborock integration. For that, see the next part.

This isn't the add-on from [Roborock Local Server](https://github.com/Python-roborock/local_roborock_server), which has the server without VacMITM's dashboard and map. Install only one of them, because they use the same ports.

## Connect Home Assistant to The Local Stack

This applies whether your local stack is running on Windows, via Docker Compose or as a Home Assistant app.

The Home Assistant Roborock integration includes a native configuration flow with custom server support (`Region: Manual`), eliminating the need to manually edit `.storage/core.config_entries`.

### Prerequisites

1. Ensure the local stack is running and has completed a cloud import snapshot from the same Roborock account used by your vacuum.
2. (Optional but recommended) Confirm the local protocol login works from a shell on the Home Assistant host or another machine that can reach the stack:

   ```bash
   curl -sk -X POST "https://api-roborock.example.com:555/api/v5/auth/email/login/code" \
     -H "Content-Type: application/json" \
     -d '{"email":"you@example.com","code":"123456"}'
   ```

   Replace `you@example.com` with `protocol_login_email` and `123456` with `protocol_login_pin`. A successful response includes `data.rriot.r.a`, `data.rriot.r.l`, and `data.rriot.r.m` pointing at your local stack.

### New Integration Setup (First-Time Setup)

If you are setting up the Roborock integration for the first time:

1. In Home Assistant, open **Settings** > **Devices & services**.
2. Click **Add Integration** and search for **Roborock**.
3. In the region selection dropdown, select **Manual**.
4. Enter your custom local server URL (e.g. `https://api-roborock.example.com:555`).
5. Enter your configured `protocol_login_email`.
6. Enter your 6-digit `protocol_login_pin` as the verification code.
7. Submit the flow. Home Assistant will connect to your local server, populate your devices, and establish the local MQTT connection.

### Existing Roborock Integration (Repointing from Cloud)

If your Roborock integration is already installed and connected to the official Roborock cloud, Home Assistant does not currently support changing the region in the options flow. You have two options:

#### Option 1: Remove and Re-add (Easiest, Clean Slate)

If you do not mind re-adding the integration:

1. In Home Assistant, open **Settings** > **Devices & services**.
2. Find the **Roborock** integration, click the three dots menu, and select **Delete**.
3. Click **Add Integration** and search for **Roborock**.
4. In the region dropdown, select **Manual**.
5. Enter your local server URL (e.g. `https://api-roborock.example.com:555`).
6. Enter `protocol_login_email` and your 6-digit `protocol_login_pin` code.

> [!NOTE]
> This has the normal side effects of deleting a initegration.

#### Option 2: Edit `core.config_entries` (Preserves Entity IDs, Dashboards & History)

If you would like to avoid deleting the integration, you must update the URLs in Home Assistant's configuration entries file:

> [!WARNING]
> Manually editing `.storage/core.config_entries` carries risk if edited incorrectly while Home Assistant is running. **Always take a backup of Home Assistant before modifying files in `.storage`.**

1. Ensure the local stack is running and has completed a cloud import snapshot from the same Roborock account used by Home Assistant.
2. Disable the Roborock integration in Home Assistant (or stop Home Assistant completely). Home Assistant writes to `.storage/core.config_entries` periodically while running, so ensure the integration is stopped before editing.
3. Make a backup copy of `/config/.storage/core.config_entries`.
4. Open `/config/.storage/core.config_entries` in a text editor and locate the Roborock entry (`"domain": "roborock"`).
5. Update the endpoints to point to your local stack:
   - `base_url` -> `https://api-roborock.example.com:555`
   - `"a"` -> `https://api-roborock.example.com:555`
   - `"l"` -> `https://api-roborock.example.com:555`
   - `"m"` -> `ssl://api-roborock.example.com:8881`
   - `username` -> configured `protocol_login_email`
   *(If you customized `https_port` or `mqtt_tls_port`, use those port numbers instead.)*
6. Save the file and restart Home Assistant.
7. Re-enable the Roborock integration. If prompted to re-authenticate, enter your 6-digit `protocol_login_pin` as the code.

The re-authentication form calls this field **verification code**, but the local
server expects the configured `protocol_login_pin`; it does not send an email.
Until re-authentication finishes, HA can still attempt MQTT login with its old
cloud credentials and produce `invalid_mqtt_credentials` in the server logs.
If that continues after accepting the local PIN, use the troubleshooting below.
This distinction was reported in
[#156](https://github.com/Python-roborock/local_roborock_server/issues/156).

### Troubleshooting

#### Invalid MQTT Credentials

Home Assistant derives the MQTT username and password from `rriot.u`, `rriot.s`, and `rriot.k`. Stale credentials commonly show up in the local server logs as:

```text
rejected MQTT CONNECT reason=invalid_mqtt_credentials
```

If you see this message:
- Ensure the local server has a cloud import snapshot from the same Roborock account used in Home Assistant.
- Ensure `base_url`, `rriot.r.a`, `rriot.r.l`, and `rriot.r.m` all point to your local stack.
- Trigger reauth in Home Assistant and enter `protocol_login_pin` so Home Assistant fetches updated MQTT credentials from your local server.

## Related Docs

- [Installation](installation.md)
- [Onboarding](onboarding.md)
- [Mobile App Options](roborock_app.md)
