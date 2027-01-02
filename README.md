# VacMITM

**Your vacuum, minus the cloud.**

<p align="center"><a href="pictures/vacmitm.webp"><img src="pictures/vacmitm.webp" width="100%" alt="VacMITM on a computer and on a phone while the vacuum cleans the living room: the map with its path, the rooms that are done and the buttons to pause it or send it home"></a></p>

<p align="center"><b><a href="#install">Download and install</a></b> &nbsp;·&nbsp; <a href="#use-it-on-your-phone">On your phone</a> &nbsp;·&nbsp; <a href="#use-it-with-matter">Matter</a> &nbsp;·&nbsp; <a href="#what-you-need">What you need</a> &nbsp;·&nbsp; <a href="#what-it-looks-like">More pictures</a></p>

VacMITM lets a Roborock vacuum run from a Windows PC or Home Assistant in your home. The vacuum talks to that instead of Roborock, so the maps of your home stay in your home. You control it from a dashboard on your computer or phone: clean rooms or areas, set no-go zones, plan cleans, look after the dock and change the vacuum's settings.

It's a Windows installer, a Home Assistant app, a dashboard and a setup guide built on [Roborock Local Server](https://github.com/Python-roborock/local_roborock_server) by **Luke Lashley** and its contributors. That project is the server itself and did the hard part. If VacMITM works for you, [star it](https://github.com/Python-roborock/local_roborock_server) or [support Luke](docs/support.md).

> **This isn't maintained.** I fixed these things for myself and share them as they are, so others can benefit. No updates or support are planned. You're welcome to fork it and carry on.
>
> It was used with one real vacuum, a Qrevo Edge 3 Pro. Read [what was tested](#what-was-tested) first.

## What it looks like

The home, the vacuum "Dusty" and its schedule in these pictures are made up. Which buttons and settings you get depends on what your vacuum can do. Click a picture to see it bigger.

### On a computer

<p align="center">
  <a href="pictures/computer-home.webp"><img src="pictures/computer-home.webp" width="49%" alt="Home: what the vacuum is doing, the next and the last clean"></a>
  <a href="pictures/computer-clean.webp"><img src="pictures/computer-clean.webp" width="49%" alt="Clean: the map, and how to clean"></a>
</p>
<p align="center">
  <a href="pictures/computer-no-go-zones.webp"><img src="pictures/computer-no-go-zones.webp" width="49%" alt="A no-go zone around a plant, with its size and the space around it"></a>
  <a href="pictures/computer-3d-map.webp"><img src="pictures/computer-3d-map.webp" width="49%" alt="The map in 3D during a clean"></a>
</p>
<p align="center">
  <a href="pictures/computer-schedule.webp"><img src="pictures/computer-schedule.webp" width="49%" alt="Schedule: planned cleans and past cleans"></a>
  <a href="pictures/computer-dock.webp"><img src="pictures/computer-dock.webp" width="49%" alt="Dock: emptying, washing, drying and the wear of the parts"></a>
</p>
<p align="center">
  <a href="pictures/computer-settings.webp"><img src="pictures/computer-settings.webp" width="49%" alt="Settings: how the vacuum treats carpets"></a>
  <a href="pictures/computer-setup-guide.webp"><img src="pictures/computer-setup-guide.webp" width="49%" alt="The setup guide"></a>
</p>

### On a phone

<p align="center">
  <a href="pictures/phone-home.webp"><img src="pictures/phone-home.webp" width="32%" alt="Home on a phone"></a>
  <a href="pictures/phone-how-to-clean.webp"><img src="pictures/phone-how-to-clean.webp" width="32%" alt="How to clean, on a phone"></a>
  <a href="pictures/phone-no-go-zones.webp"><img src="pictures/phone-no-go-zones.webp" width="32%" alt="A no-go zone on a phone"></a>
</p>
<p align="center">
  <a href="pictures/phone-schedule.webp"><img src="pictures/phone-schedule.webp" width="32%" alt="Schedule on a phone"></a>
  <a href="pictures/phone-dock.webp"><img src="pictures/phone-dock.webp" width="32%" alt="Dock on a phone"></a>
  <a href="pictures/phone-settings.webp"><img src="pictures/phone-settings.webp" width="32%" alt="Settings on a phone"></a>
</p>

## Use it on your phone

**There's no app to download.** VacMITM opens in your phone's browser, on iPhone and Android. It's the same dashboard as on a computer, made to fit the phone. Your PC or your Home Assistant device still has to be on, because the server runs there.

1. Once your server is running, open the setup guide on the computer, go to **Choose your app**, then **VacMITM**, and point the phone's camera at the code there.
2. Sign in with your dashboard password.
3. Add it to the home screen, so it opens like an app. On an iPhone, tap Share, then **Add to Home Screen**. On Android, open the browser's menu, then **Add to Home screen**.

Good to know:

- **At home** it works on your Wi-Fi, once your router knows the server's name. The setup guide shows how to do that.
- **Away from home** it works if you chose Tailscale in setup: install the Tailscale app on the phone and sign in to the same account as on the PC. Otherwise the phone needs a VPN into your home network.
- **Alerts** tell you when the vacuum is stuck, is finished or needs something. Turn them on in **Settings**, **Alerts**. On an iPhone they only work when you open VacMITM from the home screen.

If you'd rather have a separate app, the LocalRock app and the official Roborock app can use the same server. See [mobile app options](docs/roborock_app.md).

## Use it with Matter

This is for older vacuums that don't have Matter, such as the S6. VacMITM doesn't speak Matter itself, but two free programs made by others can do it: [Homebridge](https://homebridge.io) and its plugin [homebridge-roborock-matter](https://github.com/mathiashornbek/homebridge-roborock-matter) by Mathias Hornbek. Your vacuum then gets its own Matter pairing code, and no Roborock account is needed.

The plugin is made for Apple Home. Other apps that support Matter vacuums can use the same code, but may do less. In Google Home, choosing rooms may not work, and Alexa's support is patchy.

You need a vacuum that's already paired with VacMITM, a device for Homebridge that stays on, IPv6 in your home network, and the hub your app asks for, such as a HomePod or Apple TV for Apple Home.

1. [Install Homebridge](https://github.com/homebridge/homebridge/wiki), version 2.5 or newer. A Raspberry Pi or another Linux device is the safest choice. It also [runs on Windows](https://github.com/homebridge/homebridge/wiki/Install-Homebridge-on-Windows-10), but some iPhones can't connect to it there. Don't run it in Docker Desktop, because your app won't find it.
2. In Homebridge, search the plugins for `homebridge-roborock-matter` and install it.
3. Open the plugin's settings. For **Region**, choose **Custom server**. Type in the server address and the email that VacMITM's setup guide shows under **Choose your app**, **Home Assistant**.
4. Type your 6-digit PIN as the **Verification Code** and press **Verify Code**. You don't need **Send Email**. If it says "status code 403", open **Settings**, **Phones and apps** in VacMITM, allow new phones and vacuums, and try again.
5. Turn on Matter for the plugin's child bridge, save, and restart Homebridge.
6. In the plugin's settings, find your vacuum's code under **Matter Pairing** and add it in your app. The app may warn that the accessory isn't certified. That's normal here.

This was tested with a simulated S6 and a plain Matter controller: pairing, start, pause, stop, sending it home and choosing rooms worked. It hasn't been tried with a real vacuum, or in Apple Home, Google Home or Alexa.

Does your vacuum have Matter built in? See [Matter](docs/matter.md).

## What you need

- One of these two, and it has to stay on:
  - A Windows PC with 8 GB of memory and 12 GB of free space. Windows 11 version 23H2 or newer, or Windows 10 version 22H2.
  - A device with the Home Assistant Operating System, such as a Raspberry Pi or a Home Assistant Green. This way is a [beta](#home-assistant-beta).
- A second computer with Wi-Fi, for pairing. A Mac or Linux one works too.
- A router that can send the server's name to your PC or Home Assistant, and its settings. GL.iNet, OpenWrt and UniFi can. ASUS, eero, FRITZ!Box, Google, Linksys, Netgear and TP-Link need one extra device for it, such as a Raspberry Pi with Pi-hole. With Home Assistant, its AdGuard Home app can do that. The guide has steps for all of them.
- A vacuum that works with it. Most Roborock vacuums since the S4 do. The Q7 M5, L5 and TF+ and the Q10 X5 and S5 don't yet, and neither do many that were sold in China. See [tested vacuums](docs/tested_vacuums.md).

Not sure about your vacuum or router? On Windows, setup asks for both first. It tells you what yours needs before it installs anything.

## Install

- **Windows PC?** Follow the steps right below.
- **Home Assistant?** Go to [Home Assistant (beta)](#home-assistant-beta).

### Windows

1. Download [VacMITM-Installer.zip](https://github.com/carefulcobbler999/VacMITM/raw/main/VacMITM-Installer.zip).
2. Right-click it, choose **Properties**, tick **Unblock** if it's there, and choose **OK**.
3. Extract it, and move the VacMITM folder to a place where it can stay, for example `C:\VacMITM`. Don't use OneDrive.
4. Double-click **Install VacMITM**. Choose your vacuum and your router from the lists, and setup shows what to do and in which order. Some vacuums need an update first or a certain kind of certificate, and a few can't be paired yet.
5. When it's done, follow the guide it opens.

Setup also installs what the server needs, about 1 GB: Docker Desktop, WSL and, if you choose it, Tailscale. Windows usually has to restart once. `READ ME FIRST.txt` in the zip says what to do if Windows blocks it.

These pictures show setup with an S6 and an ASUS router. What it says depends on what you choose.

<p align="center">
  <a href="pictures/installer-vacuum.webp"><img src="pictures/installer-vacuum.webp" width="49%" align="top" alt="Setup asks which vacuum you have and says what an S6 needs, in order"></a>
  <a href="pictures/installer-router.webp"><img src="pictures/installer-router.webp" width="49%" align="top" alt="Setup asks which router you have and says that an ASUS needs one extra device"></a>
</p>
<p align="center">
  <a href="pictures/installer-name.webp"><img src="pictures/installer-name.webp" width="49%" align="top" alt="Setup asks how the server should get its name and marks what is best for an S6"></a>
  <a href="pictures/installer-form.webp"><img src="pictures/installer-form.webp" width="49%" align="top" alt="Setup asks for a password and a PIN"></a>
</p>
<p align="center">
  <a href="pictures/installer-progress.webp"><img src="pictures/installer-progress.webp" width="49%" align="top" alt="Setup shows each step while it installs"></a>
  <a href="pictures/installer-done.webp"><img src="pictures/installer-done.webp" width="49%" align="top" alt="Setup is done and opens the guide"></a>
</p>

### Home Assistant (beta)

The server, the dashboard with the map and the setup guide in one Home Assistant app. It hasn't been tried with a real vacuum yet, and live video from the camera isn't included.

1. Add VacMITM to Home Assistant with this button, or paste `https://github.com/carefulcobbler999/VacMITM` under **Settings**, **Apps**, **Install app**, then **Repositories** in the menu at the top right.

   [![Add to my Home Assistant](https://img.shields.io/badge/Add_to_my-Home_Assistant-41BDF5?logo=home-assistant&style=for-the-badge)](https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2Fcarefulcobbler999%2FVacMITM)

2. Find **VacMITM** in the list of apps and choose **Install**. This takes a few minutes, or longer on a small device.
3. Follow its **Documentation** tab. It's [here](home_assistant_addon/DOCS.md) too, if you want to read it first.

## What was tested

- **On one real vacuum:** pairing, the map, starting and pausing a clean, mopping, sending it home, no-go zones and Find.
- **Only with simulated vacuums:** most other settings and dock features, planned cleans, and every other model. The commands match the ones Roborock's own app sends, so most should work, but only a real vacuum can prove it.
- **In Home Assistant:** only with a simulated vacuum, on an ordinary computer and without a full Home Assistant around it. Not on a Raspberry Pi or a Home Assistant Green.
- **Not yet tried:** the installer from start to finish on an empty PC, a name from DuckDNS, dynv6 or your own domain with a real account, and live video from the camera. What setup says about each vacuum comes from other people's reports.

The [known limitations](docs/known_limitations.md) say more. If something doesn't work, you can open an issue here so others see it, but don't expect a fix. Name your vacuum's model and your router, and leave out passwords, addresses and pictures of your map.

## Without Windows or Home Assistant

The server also runs with Docker Compose on Linux, see [Installation](docs/installation.md). The pages in `docs` come from Roborock Local Server and mostly use its name.

## Why it's separate from Luke's project

VacMITM adds a Windows installer, a Home Assistant app, a new dashboard and a page for the map and the vacuum's settings on top of Luke's server. That's why it has its own repository.

- **Where it started:** Roborock Local Server at commit [d8f2f3f](https://github.com/Python-roborock/local_roborock_server/commit/d8f2f3f5e1ec5317c68edd642da29968e5b378c2) of December 17, 2026, nine commits after version 1.3.0. Anything newer than that isn't included.
- **How it was made:** built with the help of AI.
- **Problems with VacMITM:** please don't report them to Luke's project, unless they also happen with the original.

## Credits

VacMITM is built on the work of others:

- **[Roborock Local Server](https://github.com/Python-roborock/local_roborock_server)** by **Luke Lashley** and its [contributors](https://github.com/Python-roborock/local_roborock_server/graphs/contributors). MIT license, Copyright (c) 2026 Luke Lashley. The server, the pairing and most of the pages in `docs` are theirs, with changes for VacMITM.
- The people that project thanks: [Dennis Giese](https://dontvacuum.me/) for the research on Roborock vacuums, [Sören Beye](https://github.com/Hypfer) for [Valetudo](https://valetudo.cloud/), [rovo89](https://github.com/rovo89) for tips and advice, [python-miio](https://github.com/rytilahti/python-miio), [humbertogontijo](https://github.com/humbertogontijo) and [allenporter](https://github.com/allenporter) for python-roborock, and [rccoleman](https://github.com/rccoleman), its first beta tester.
- **[LocalRock Web](https://github.com/DonSidro/LocalRock-Web)** by **Sidon Kodraliu**, which comes from the app [LocalRock](https://github.com/DonSidro/LocalRock). MIT license, Copyright (c) 2026 Sidon Kodraliu. It does the talking to the vacuum for the map and the settings. [map_page](map_page/README.md) says what was changed.
- The typeface [Geist](https://github.com/vercel/geist-font). SIL Open Font License, Copyright (c) 2023 Vercel, in collaboration with basement.studio.

The pictures of vacuums and docks were made for VacMITM.

## Disclaimer

This software is provided "as is", without warranty of any kind. Running this stack involves modifying how your Roborock vacuum communicates with the network. You are solely responsible for any damage to your hardware, data loss, network exposure, or other consequences. Use at your own risk. This project is not affiliated with, endorsed by, or sponsored by Roborock.

## License

[MIT](LICENSE), like Roborock Local Server. [LocalRock Web](map_page/localrock-web/LICENSE) and [Geist](src/roborock_local_server/admin_ui/fonts/OFL.txt) keep their own licenses.
