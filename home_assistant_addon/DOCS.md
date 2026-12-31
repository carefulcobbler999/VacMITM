# VacMITM in Home Assistant

**This is a beta.** It was tested with a pretend vacuum on an ordinary computer. Nobody has tried it with a real vacuum, a Raspberry Pi or a Home Assistant Green yet. It isn't maintained.

## What you need

- Home Assistant on a device that stays on, with **Settings**, then **Apps**. That's there in the Home Assistant Operating System, such as on a Home Assistant Green, a Raspberry Pi or a virtual machine. Home Assistant in Docker doesn't have it.
- A second computer with Wi-Fi, for pairing. Windows, Mac or Linux.
- A router that can send a name to a device in your home. GL.iNet, OpenWrt and UniFi can. ASUS, eero, FRITZ!Box, Google, Linksys, Netgear and TP-Link can't, but the AdGuard Home app for Home Assistant can do it for them.
- A vacuum that works with it. Most Roborock vacuums since the S4 do. Look yours up in [tested vacuums](https://github.com/carefulcobbler999/VacMITM/blob/main/docs/tested_vacuums.md) first, because some need an update or a certain certificate.

Do you already run VacMITM or Roborock Local Server on a PC? A vacuum can only talk to one of them.

## 1. Get a name for your server

Your vacuum finds the server by a name, and that name has to start with `api-`. Choose one of these:

| | What it costs | What to do |
| --- | --- | --- |
| **DuckDNS** | Free | Sign in at [duckdns.org](https://www.duckdns.org) and add a name such as `api-rr`, with at most 19 characters. Copy the token at the top of the page. If you already use DuckDNS for Home Assistant, add a second name. The token stays the same. |
| **dynv6** | Free | Make an account at [dynv6.com](https://dynv6.com) and add a short name such as `k7wq.v6.army`. Your server is then `api-r.k7wq.v6.army`. Copy the HTTP token from [Keys](https://dynv6.com/keys). |
| **Cloudflare** | A domain of your own | Put `api-` before a name in your domain, such as `api-vac.example.com`. Then [make a token](https://github.com/carefulcobbler999/VacMITM/blob/main/docs/cloudflare_setup.md#create-the-cloudflare-token). |
| **My own certificate** | Depends | Put the two files in Home Assistant's `ssl` folder, as `fullchain.pem` and `privkey.pem`. You renew them yourself. |

The name is only used inside your home. You don't open any ports in your router.

## 2. Fill in the settings

Open the **Configuration** tab.

- **Your vacuum:** choose it from the list, so it gets the right kind of certificate.
- **Where the server gets its name**, **Server name** and **Token:** from step 1.
- **Your email address:** most vacuums need it for their certificate. If yours doesn't, you can leave it empty.
- **Dashboard password:** at least 8 characters.
- **App PIN:** 6 digits of your choice. Other apps use it together with the app sign-in name.

The S4, S5 Max, S6, S6 Pure, S7, S7 Pro Ultra, Q5 and Q7 Max only accepted a certificate from Actalis so far. That needs a free account at [actalis.com](https://www.actalis.com) and its two codes. To see their fields, turn on **Show unused optional configuration options**.

Choose **Save**.

## 3. Start it

On the **Info** tab, choose **Start**. Then look at the **Log** tab. The first start gets the certificate, which can take a few minutes. When it's ready, it says `Your dashboard is` and the address. If something is wrong, it says what to change.

Turn on **Start on boot** and **Watchdog** too.

## 4. Open the dashboard and follow the guide

Choose **Open Web UI** on the **Info** tab, while you're at home. Your router doesn't know the server's name yet, so your browser warns you the first time. That's normal here. Choose to go on, and sign in with your dashboard password.

The setup guide then helps you with your router, pairs your vacuum and sets up your phone. Once your router knows the name, open the dashboard at the address from the **Log** tab, without a warning.

## On your phone

There's no app to download. Open the dashboard in your phone's browser, on iPhone or Android, and add it to the home screen. The guide has a code to scan for that, under **Choose your app**, then **VacMITM**. Away from home, your phone needs a VPN into your home network.

Home Assistant's own Roborock integration can use this server too. Add it with the region **Manual**. The guide shows how, under **Choose your app**, then **Home Assistant**.

## Good to know

- **Changing something:** save it on the **Configuration** tab, then restart VacMITM. If you change the server name, you have to pair the vacuum again.
- **Certificates:** they renew by themselves about a month before they run out, except your own.
- **Backups:** Home Assistant's backups include VacMITM's settings and your vacuum's details.
- **Ports:** 555 and 8881. You can change them under **Network**, before you pair the vacuum.
- **Not included:** live video from the vacuum's camera, and a name from Tailscale.

## If something's wrong

- **It stops right after it starts:** the last lines on the **Log** tab say why.
- **The dashboard doesn't open by its name:** your router doesn't know the name yet. **Open Web UI** still works at home.
- **Pairing keeps failing:** your vacuum may not accept the certificate. The guide says which kind worked for others.

You can [open an issue](https://github.com/carefulcobbler999/VacMITM/issues) so others see it, but don't expect a fix. Leave out passwords, tokens, addresses and pictures of your map.

## Credits

VacMITM is built on [Roborock Local Server](https://github.com/Python-roborock/local_roborock_server) by Luke Lashley and its contributors, and on [LocalRock Web](https://github.com/DonSidro/LocalRock-Web) by Sidon Kodraliu. Please don't report problems with VacMITM to them. It's shared as it is, without any warranty, and it isn't affiliated with Roborock.
