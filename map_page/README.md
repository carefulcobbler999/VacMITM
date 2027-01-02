# Clean, Schedule, Dock and the vacuum's settings

These parts of the dashboard are VacMITM's own page on top of [LocalRock Web](https://github.com/DonSidro/LocalRock-Web) 1.1.0
by Sidon Kodraliu, used under the MIT license. LocalRock Web does the talking to the vacuum. Its license is in
[localrock-web/LICENSE](localrock-web/LICENSE), and the page names it in Settings, under **Voice, pets and smart home**.

| Here | What it is |
| --- | --- |
| `localrock-web/` | LocalRock Web as published, commit `01d35be703a07e39ae4203640feeadedd90dfbc3`, without its tests and simulator. Two things differ: its error messages, results and descriptions of things on the floor are in our own words, and its 21 furniture pictures are gone, the list shows the drawings from the map instead. |
| `libraries/` | LocalRock Web's list of libraries, with `express` 4.22.3 and `ws` 8.23.4 in place of older versions with known security holes. Used instead of the list in `localrock-web/`. |
| `page/web/` | What people see: Clean, Schedule, Past cleans, Dock and the vacuum's settings. Plain JavaScript, no framework. `page/main.js` starts it. `page/shell.js` talks with the dashboard around it, see below. `page/signs.js` draws the moving icons, `page/pictures.js` the moving picture of the carpet settings. Before a vacuum is paired it opens too, greyed out and without values: `page/blank.js` stands in for the vacuum. |
| `page/server/vacmitm.ts` | What the page needs and LocalRock Web doesn't have: a start that checks that the vacuum really works, planned cleans with rooms, saved cleans, whether a new map still needs its six steps, and the switches for the camera, quiet hours and drying. Kept in `data/map/vacmitm.json`. |
| `page/shared/levels.ts` | The levels of suction and water and the routes, their numbers, and which vacuum has which. Both the page and the server use it, see below. `page/shared/docks.ts` has the docks that clean their own tray. |
| `page/shared/areas.ts` | The areas behind **Remove** and **Under Furniture** in Edit map: the commands, the limits, and how a save is checked on the next map. |
| `page/server/course.ts` | Reads the steps a vacuum writes down while it cleans: which rooms are done, which still come and how long that takes. |
| `page/server/steps.ts` | Sends our page only what changed on the map, about once a second while the vacuum drives. |
| `page/server/push.ts` | Alerts, see below. |
| `adapt.py` | The changes that make LocalRock Web fit VacMITM and put our page in front. They run while the container is built. |
| `vacmitm.css` | VacMITM's colors and typeface for LocalRock Web's own screens. |
| `Dockerfile`, `start.sh` | Its own container, `vacmitm-map`. |

LocalRock Web's own page is still there as `more.html`, for the few things only it has, like the camera. Settings links to those,
when the vacuum has them. What `adapt.py` takes out of it is what the dashboard already has: signing in, the server's address, adding a vacuum, vacuum updates, its
own menu, and the choice between light and dark.

## Inside the dashboard

This page has no menu of its own. The dashboard (`admin_ui/dashboard.html`) shows it in a frame and keeps the five menus around it. Both come from the
same address, so they call each other directly: `window.vac` in here (go to a screen, press a button, look for a setting) and `window.vacShell` out
there (what the vacuum is doing, for Home, messages, and links to other pages). The frame stays loaded while another menu is open, so Home is always up to
date and the map opens at once. Opened by itself, this page goes to the dashboard. `?alone` stops that, for tests.

## Two ways to draw the map

`page/floor.js` paints the whole map again for every picture. That's fine on a phone or computer, but too slow for the processor of a TV. `page/fast.js` has a second way:
floor.js paints the map once onto a few sheets, and the graphics chip (WebGL 2) turns, tilts and stacks them. Both ways look the same and use the same camera.

Each screen chooses for itself under **Settings**, **Map on this screen**, kept in the browser as `map.draw`: `auto` (the fast way only on an LG TV), `original` or `fast`.
Where the fast way doesn't start or stops working, the page goes back to the original by itself. What it can't draw, like a zone someone is dragging, floor.js draws as before, see `can()`.
To turn it off for every screen, set `OFFERED` in `fast.js` to `false`. What people chose is kept.

## No-go zones and photos

`page/edit.js` has the No-go zones tool, `page/zones.js` its measuring, `page/photos.js` the photos. The gray squares are what the vacuum's laser
hit, 5 cm each. Things it recognized come from the map too. It forgets them when a clean starts, so the browser remembers them for up to 14 days.
Every map on the page draws the same squares, zones and things (`page/floor.js`). Vacuums that don't send the squares get the outline of the home.
Rugs the vacuum found by itself are in the map as `seenRugs` (see `adapt.py`) and are never sent back.

Photos are off until someone turns them on. All switches of the camera are in one number, the vacuum's `camera_status`. `camera` in `vacmitm.ts` changes
only the bits of one switch (`EYES`) and leaves alone what it doesn't know.
The photos stay on the vacuum, and the page gets them from there.

## Alerts

`server/push.ts` sends them with Web Push, so they also arrive while the page is closed. Each browser gives this server an address at its maker's push
service and a key. The server encrypts every alert with that key and needs no account anywhere. `data/map/alerts.json` keeps the devices and the server's
own key. What counts as an alert is LocalRock Web's own part (`RobotAlert`). `page/alerts.js` is the browser's side, `web/public/alerts-worker.js` shows
the alert.

## Remove and Under Furniture

Both are lists of areas the vacuum keeps with its map, blocks 47 and 52. Each area has a mark in front of its corners: 0 = drawn by a person, 1 = found by the
vacuum, 2 = found, but to be ignored. A save sends the whole list, removed areas with their marks, areas under furniture only with 0 and 2. The vacuum keeps
the others by itself. The tools are only there when the vacuum has bit 71 (Remove) or 116 (Under Furniture). Like Roborock's app, the page allows ten of each,
half a meter away from the dock. This was tried with a simulated vacuum, not yet on a real one.

## Levels

`shared/levels.ts` has them all, `page/picks.js` draws them for Clean and for planned cleans. What a vacuum doesn't have becomes the closest it has.

- **Max+** is 108. No vacuum says whether it has it, so the file lists the models: most have it only without mopping. If the vacuum refuses 108, the server sends Max.
- **Water** is a word or a step from 1 to 30. Vacuums with the slider (bit 106) take 220 plus the step, others 201 to 203, and 208 for Extreme with bit 45.
- **Routes:** with bit 108 there are Fast, Standard and Deep+ for every kind of clean. Without it, Deep and Deep+ are only for mopping.
- **Single rooms:** the vacuum's table also keeps how often (bit 51) and vacuuming first (bit 93). `adapt.py` makes LocalRock Web keep both, and anything else in the table.

All of it was tried with a simulated vacuum, not yet on a real one.

## Changing a clean that runs

- **Skip:** `app_skip_current_cleaning_area` with `{"source": 2}` leaves the room the vacuum is in. There is no command for another room, so `mind()` in `server/vacmitm.ts`
  waits until the vacuum gets there. It's sent once per room: a second one would skip the next room too.
- **Clean now:** `app_start_replenish_clean_area` with one rectangle, in steps of 50 mm and at least 500 mm wide. A room goes as the rectangle that fits it best (`boxOf` in
  `web/page/home.js`). If that covers more than 93% of the room, the room's own turn later is left out.
- **Rooms and time left:** `get_rt_clean_detail` lists the steps of the running clean. The time comes from how long each room took in the last three cleans, otherwise from the
  vacuum's own guess (`app_get_clean_estimate_info`), which is a rough one.
- Both buttons only show with bits 25 (skip) and 26 (area) in the vacuum's feature set. They were tried with a simulated vacuum, not yet on a real one.

## Rooms again

A clean that runs can't be given more rooms, so the page keeps them on this server (`againSet`), and `follow()` in `server/vacmitm.ts` starts them after it.
It only does that when the vacuum's own list says the clean was finished (`afterClean`): one that a person ended or that got stuck must not start again
by itself. Suction, water and route stay as that clean left them.

## Leaving the mops off

After every clean, some vacuums set themselves back to mopping. They then put their mops on at the dock, also after a clean without mopping, and take them
off again for the next one. `shed()` in `server/vacmitm.ts` sets such a vacuum back to vacuum only once the clean is over, and watches whether the mops stay
off. After two tries in a row that didn't work, it stops trying. The switch is on the Dock page. It was tried with a simulated vacuum, not yet on a real one.

## Planned cleans

This container starts them itself, so the computer VacMITM runs on has to be on at that time. A clean that was due while it was off
is not made up for later than 5 minutes. The Schedule page then says so. A planned clean is written down as done before its first
command goes out, so a restart in that moment can't start it twice.

## How it's kept safe

- The container has no open port. The only way in is `/admin/map/`, which asks for the dashboard's sign-in
  (`src/roborock_local_server/map_page.py`).
- VacMITM and this container share one random key, in `data/map/key`. With it, VacMITM opens the page and signs it in to the server.
  Nobody has to type it. Delete the `data/map` folder and restart both containers to get a new one.
- Firmware updates, adding vacuums, sign-in and server settings are refused there, whatever the page asks for.

## Updating LocalRock Web

1. Replace the files in `localrock-web/` with the same ones from the newer commit, and write its number in the table above.
2. Copy its `package.json` and `package-lock.json` to `libraries/`. In that folder, run `npm audit --omit=dev` and update what it names.
3. Run `docker compose build vacmitm-map`. If a change no longer finds its place, or our page no longer fits, the build stops and names it. Fix it in `adapt.py` or `page/`.
4. Check in `localrock-web/server/http.ts` whether the page got new requests, and add the harmless ones to `_ALLOWED` in `map_page.py`.
