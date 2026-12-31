"""Turns LocalRock Web into the "Map & cleaning" page of VacMITM. Runs while the container is built (see README.md here).

Usage: adapt.py <LocalRock Web folder> <css file> <folder with our own page>
Every change must find its place exactly once. If one does not, because LocalRock Web was updated, this stops and names it.
"""
import pathlib, shutil, sys
root = pathlib.Path(sys.argv[1])
def sub(path, *pairs):
    p = root / path; t = p.read_text(encoding="utf-8")
    for old, new in pairs:
        assert t.count(old) == 1, (path, t.count(old), old[:70])
        t = t.replace(old, new)
    p.write_text(t, encoding="utf-8", newline="\n")

# One place that says how this page is shown inside VacMITM.
(root / "web/src/embedded.tsx").write_text('''import type { ReactNode } from 'react';

/*
 * This copy runs inside VacMITM's dashboard as "Map & cleaning". VacMITM signs it in, adds vacuums, handles
 * their updates and chooses light or dark, so the screens for those are left out and link there instead.
 */

/** A link to one of the dashboard's own pages. It opens in the whole window, not inside this frame. */
export function DashboardLink({ page, children, className }: { page: 'my-vacuum' | 'my-server' | 'guide'; children: ReactNode; className?: string }) {
  return <a href={`/admin#${page}`} target="_top" className={className}>{children}</a>;
}

/** Shown in place of the sign-in screens. The dashboard signs this page in by itself, usually within a second or two. */
export function NotReady() {
  return (
    <div className="splash">
      <h1>Getting the map ready</h1>
      <p className="muted">This takes a few seconds after the server starts.</p>
    </div>
  );
}
''', encoding="utf-8", newline="\n")

sub("web/src/main.tsx", ("import './styles.css';\n", "import './styles.css';\nimport './vacmitm.css';\n"))
sub("web/index.html", ("<title>LocalRock</title>", "<title>Map &amp; cleaning</title>"))

sub("web/src/App.tsx",
    ("import { LoginScreen, PasswordScreen, ServerScreen } from './screens/Setup';\n", "import { NotReady } from './embedded';\n"),
    ("import { AddVacuumScreen } from './screens/AddVacuum';\n", ""),
    ("{gate === 'password' && <PasswordScreen onDone={() => setGate('open')} />}", "{gate === 'password' && <NotReady />}"),
    ("  if (!app.serverBaseUrl) return <ServerScreen />;\n  if (!app.signedIn) return <LoginScreen />;\n", "  if (!app.serverBaseUrl || !app.signedIn) return <NotReady />;\n"),
    # No second menu next to the dashboard's own, and no sign out.
    ("  const [drawer, setDrawer] = useState(false);\n  const [confirmLogout, setConfirmLogout] = useState(false);\n  const routeKey = JSON.stringify(route);\n  useEffect(() => setDrawer(false), [routeKey]);\n", ""),
    ("    <div className={`shell ${drawer ? 'drawer-open' : ''}`}>\n      <Sidebar route={route} onSignOut={() => setConfirmLogout(true)} />\n      <div className=\"drawer-scrim\" onClick={() => setDrawer(false)} />\n", "    <div className=\"shell\">\n"),
    ("""        <div className="mobile-bar">
          <IconButton icon="menu" label="Open navigation" onClick={() => setDrawer(true)} />
          <span className="strong">LocalRock</span>
        </div>
""", ""),
    ("""      {confirmLogout && (
        <ConfirmDialog
          title="Sign out?"
          text="You'll need the email and login code again to control your vacuums."
          confirm="Sign out"
          danger
          onConfirm={() => void attempt(() => post('api/logout'))}
          onClose={() => setConfirmLogout(false)}
        />
      )}
""", ""),
    ("    case 'add': return <AddVacuumScreen key={route.duid ?? ''} preselect={route.duid ?? null} />;\n", "    case 'add': return <DeviceListScreen />;\n"),
)
t = (root / "web/src/App.tsx").read_text(encoding="utf-8")
a, b = t.index("function Sidebar("), t.index("/** Link and session problems")
t = t[:a] + t[b:]
for old, new in (("import type { DeviceSummary } from '../../shared/api';\n", ""), ("import { batteryColor, statusLine } from './robotStatus';\n", ""),
                 ("import { ConfirmDialog, IconButton, Link, Spinner, Toasts } from './ui';", "import { Spinner, Toasts } from './ui';")):
    assert t.count(old) == 1, old; t = t.replace(old, new)
(root / "web/src/App.tsx").write_text(t, encoding="utf-8", newline="\n")

# App settings: only what VacMITM doesn't have. Alerts, and the camera switch.
p = root / "web/src/screens/AppSettings.tsx"; t = p.read_text(encoding="utf-8")
def cut(t, start, end): a = t.index(start); return t[:a] + t[t.index(end, a):]
t = cut(t, '        <Panel title="Server">', '        <Panel title="Video">')
t = cut(t, '        {pagePassword && (', '        <Panel title="About">')
t = cut(t, '      {confirmLogout && (', '    </div>\n  );\n}\n')
t = cut(t, "  useEffect(() => {\n    get<", "  const notify = (")
for old, new in (("import { useEffect, useState } from 'react';\nimport { get, post } from '../api';\nimport { attempt, toast, useStore } from '../store';\nimport { setThemeMode, useThemeMode, type ThemeMode } from '../theme';\nimport { ConfirmDialog, PageHeader, Panel, Segmented, SettingRow, Switch } from '../ui';\n",
                  "import { useState } from 'react';\nimport { post } from '../api';\nimport { attempt, useStore } from '../store';\nimport { PageHeader, Panel, SettingRow, Switch } from '../ui';\n"),
                 ("import { ServerScreen } from './Setup';\n", ""), ("  const theme = useThemeMode();\n", ""),
                 ("  const [editServer, setEditServer] = useState(false);\n  const [confirmLogout, setConfirmLogout] = useState(false);\n  const [pagePassword, setPagePassword] = useState(false);\n", ""),
                 ('<PageHeader title="Settings" />', '<PageHeader title="Alerts" />'),
                 ("LocalRock Web watches your robots while it runs and shows alerts in any open tab.", "They show on this page while it is open."),
                 ("""            A web version of LocalRock for robot vacuums on a self-hosted local_roborock_server. Not affiliated with
            or endorsed by Roborock. Settings and the server session are stored in the server's data folder.
""", """            The map, cleaning and vacuum settings come from LocalRock Web by Sidon Kodraliu (MIT license), changed to fit
            VacMITM. Not affiliated with or endorsed by Roborock.
""")):
    assert t.count(old) == 1, old[:60]; t = t.replace(old, new)
p.write_text(t, encoding="utf-8", newline="\n")

sub("web/src/screens/Devices.tsx",
    ("            <button type=\"button\" className=\"btn\" onClick={() => navigate({ name: 'add' })}><Icon name=\"add\" />Add vacuum</button>\n          </>", "          </>"),
    ('<Empty icon="robot" title="No vacuums yet" text="Vacuums imported on your server show up here.">\n            <button type="button" className="btn" onClick={() => navigate({ name: \'add\' })}><Icon name="add" />Add vacuum</button>',
     '<Empty icon="robot" title="No vacuum yet" text="Once your vacuum is added, its map shows here.">\n            <DashboardLink page="guide" className="btn">Add your vacuum</DashboardLink>'),
    ("import { navigate, vacRoute } from '../router';", "import { vacRoute } from '../router';\nimport { DashboardLink } from '../embedded';"),
    ("<Link to={{ name: 'add', duid: device.duid }} className=\"robot-card-map\" title={`Pair ${device.name}`}><Icon name=\"robot\" size={40} className=\"muted\" /></Link>", "<div className=\"robot-card-map\"><Icon name=\"robot\" size={40} className=\"muted\" /></div>"),
    ("Your server has never heard from this robot. Pair it with Add vacuum to control it here.", "This vacuum has not connected to your server yet."),
    ("<Link to={{ name: 'add', duid: device.duid }} className=\"btn secondary sm\">Add vacuum</Link>", "<DashboardLink page=\"guide\" className=\"btn secondary sm\">Finish setup</DashboardLink>"),
)

# The vacuum's own page: "Overview" is the dashboard's word, and updates live on My vacuum.
sub("web/src/screens/Vacuum.tsx", ("['overview', 'Overview', 'map']", "['overview', 'Map', 'map']"),
    ("'Refresh the map (Overview)'", "'Refresh the map (Map)'"), ("tool (Overview)'", "tool (Map)'"),
    ("                { label: 'Keyboard shortcuts',", "                { label: 'Alerts', icon: 'error', onClick: () => navigate({ name: 'settings' }) },\n                { label: 'Keyboard shortcuts',"))
p = root / "web/src/screens/VacuumSettings.tsx"; t = p.read_text(encoding="utf-8")
t = cut(t, "/** The update check and install, from", "function sectionHas(")
for old, new in (("          <FirmwarePanel snap={snap} actions={actions} />\n", '          <p className="small muted">Updates are on <DashboardLink page="my-vacuum">My vacuum</DashboardLink>.</p>\n'),
                 ("import { FIRMWARE_MIN_BATTERY, firmwareInstallBlocker, firmwareProgressText, firmwareRunning } from '../../../shared/firmware';\n", "import { DashboardLink } from '../embedded';\n"),
                 ("Load the map on the Overview tab to see the rooms.", "Load the map on the Map tab to see the rooms.")):
    assert t.count(old) == 1, old[:60]; t = t.replace(old, new)
p.write_text(t, encoding="utf-8", newline="\n")
for f in ("web/src/screens/Setup.tsx", "web/src/screens/AddVacuum.tsx"): (root / f).unlink()

# The dashboard's moving picture of the vacuum, from the same script and the same picture files as on Overview.
(root / "web/src/picture.tsx").write_text('''import { useEffect, useRef, useState } from 'react';
import { describeState } from '../../shared/codes';

/* The moving picture of a vacuum and its dock. It is drawn by the dashboard's own scene.js, which this page loads too. */

interface VacScene { show(look: string, mode: string, label: string): HTMLElement }
declare const Scene: { new (): VacScene; LOOKS: Record<string, unknown> };
declare const LOOK_OF: Record<string, string>;
declare function modeOf(code: number | undefined, battery: number | undefined, trouble: boolean): string;

// The owner can pick the color or the dock on My vacuum. Asked for once per visit.
let picks: Promise<Record<string, string>> | null = null;
const ownPicks = () => (picks ??= fetch('/admin/api/progress').then((r) => r.json()).then((r) => (r.pictures ?? {}) as Record<string, string>).catch((): Record<string, string> => ({})));

export function VacuumPicture({ duid, name, model, state, battery, errorCode = 0, offline = false }: {
  duid: string; name: string; model: string | null; state?: number; battery?: number; errorCode?: number; offline?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const scene = useRef<VacScene | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  useEffect(() => { void ownPicks().then((all) => setPick(all[duid] ?? '')); }, [duid]);
  useEffect(() => {
    if (pick === null || !box.current || typeof Scene === 'undefined') return;
    const code = model?.split('.').pop() ?? '';
    const look = pick in Scene.LOOKS ? pick : LOOK_OF[code] ?? 'edge';
    const doing = offline || state === undefined ? 'Not connected' : describeState(state);
    scene.current ??= new Scene();
    box.current.append(scene.current.show(look, offline || state === undefined ? 'offline' : modeOf(state, battery, errorCode !== 0), `${name} and its dock. ${doing}`));
  }, [pick, model, state, battery, errorCode, offline, name]);
  return <div className="vac-picture" ref={box} />;
}
''', encoding="utf-8", newline="\n")
sub("web/index.html", ('    <script type="module" src="/src/main.tsx"></script>', '    <script src="/admin/scene.js?3"></script>\n    <script type="module" src="/src/main.tsx"></script>'))
sub("web/src/screens/Vacuum.tsx",
    ("import { useRobotActions } from '../useRobot';", "import { useRobotActions } from '../useRobot';\nimport { VacuumPicture } from '../picture';"),
    ("      <div className=\"stats\">\n        <div className=\"stat\">\n          <span className=\"stat-label\">Battery</span>", "      <VacuumPicture duid={duid} name={snap.name} model={snap.model} state={s.state} battery={battery} errorCode={s.errorCode} offline={snap.lastKnown !== null} />\n      <div className=\"stats\">\n        <div className=\"stat\">\n          <span className=\"stat-label\">Battery</span>"))
sub("web/src/screens/Devices.tsx",
    ("{map ? <MapThumb map={map} /> : <Icon name=\"robot\" size={40} className=\"muted\" />}", "{map ? <MapThumb map={map} /> : <VacuumPicture duid={device.duid} name={device.name} model={device.model} state={snap?.status.state} battery={snap?.status.battery} errorCode={snap?.status.errorCode} offline={!device.online} />}"),
    ("import { DashboardLink } from '../embedded';", "import { DashboardLink } from '../embedded';\nimport { VacuumPicture } from '../picture';"))

# The same words as on the dashboard, no technical line under the numbers, and the map on the page's own background.
sub("web/src/screens/Vacuum.tsx",
    ('title="Return to dock (D)"><Icon name="home" />Dock</button>', 'title="Send home (D)"><Icon name="home" />Send home</button>'),
    ("'Beeping...' : 'Find robot'", "'Calling...' : 'Find it'"),
    ('      <p className="muted tiny">Map: {snap.mapStatus}</p>\n', ""))
sub("web/src/screens/Devices.tsx", ('<Icon name="home" />Dock', '<Icon name="home" />Send home'))
sub("web/src/map/render.ts", ("  background: '#000000',\n", "  background: null,\n"))
sub("web/src/map/MapView.tsx", ("hero ? (dark ? HERO_DARK : HERO) : dark ? DARK : LIGHT", "dark ? (hero ? HERO_DARK : DARK) : LIGHT"), ("  DARK, HERO, HERO_DARK,", "  DARK, HERO_DARK,"))

# VacMITM's colors and typeface. Loaded after LocalRock Web's own styles, so only the differences are here.
(root / "web/src/vacmitm.css").write_text(pathlib.Path(sys.argv[2]).read_text(encoding="utf-8"), encoding="utf-8", newline="\n")

# The page people see is VacMITM's own, in page/. LocalRock Web's page stays next to it as more.html, for the few things only it has
# (camera, Matter, furniture). Both use the same server, and ours adds planned cleans, saved cleans and a start that checks the answer.
(root / "web/index.html").rename(root / "web/more.html")
shutil.copytree(sys.argv[3], root, dirs_exist_ok=True)
sub("vite.config.ts", ("    emptyOutDir: true,\n", """    emptyOutDir: true,
    rollupOptions: { input: ['index.html', 'more.html'].map((name) => fileURLToPath(new URL(`./web/${name}`, import.meta.url))) },
"""))
# Our part of the server: its actions are asked first, and its clock for planned cleans starts with the server.
sub("server/vacuumCalls.ts",
    ("import type { VacuumRepository } from './vacuum/repository.js';\n", "import type { VacuumRepository } from './vacuum/repository.js';\nimport { ownCall } from './vacmitm.js';\n"),
    ("  const call = Object.prototype.hasOwnProperty.call(CALLS, name) ? CALLS[name] : undefined;\n",
     "  const own = ownCall(app, duid, name, args);\n  if (own) return own;\n  const call = Object.prototype.hasOwnProperty.call(CALLS, name) ? CALLS[name] : undefined;\n"))
sub("server/index.ts",
    ("import { log } from './log.js';\n", "import { log } from './log.js';\nimport { startOwn } from './vacmitm.js';\n"),
    ("const app = new App();\n", "const app = new App();\nstartOwn(app);\n"))
# Which of these four the vacuum really answered. Without that, our page couldn't tell an answer from a default.
sub("server/vacuum/repository.ts",
    ("  async fetchRobotSettings(): Promise<void> {\n", "  async fetchRobotSettings(): Promise<string[]> {\n"),
    ("    if (carpet !== null) this.robotSettings = { ...this.robotSettings, carpetMode: carpet };\n    this.changed();\n",
     "    if (carpet !== null) this.robotSettings = { ...this.robotSettings, carpetMode: carpet };\n    this.changed();\n"
     "    return Object.entries({ volume, lock, led, carpet }).flatMap(([name, answer]) => (answer === null ? [] : [name]));\n"))
# Rugs the vacuum found by itself. They are not in the list people can edit, and that list may never get them: saving it would turn them
# into rugs a person drew. So they get a field of their own, only to be looked at.
# Vacuums whose video people have seen through this server (docs/camera.md), next to the ones LocalRock Web already lets you try.
sub("shared/camera.ts", ("  'roborock.vacuum.a144', // Saros 10R\n", "  'roborock.vacuum.a144', // Saros 10R\n" + "".join(f"  'roborock.vacuum.{code}',\n" for code in ("a197", "a226", "a232", "a245", "a288", "a298", "a328"))))
sub("shared/map.ts", ("  carpetAreas: MapZone[];\n", "  carpetAreas: MapZone[];\n  /** Rugs the vacuum found by itself (legacy block 39). Shown, never sent back. */\n  seenRugs?: MapZone[];\n"))
sub("shared/api.ts", ("  carpetAreas: MapZone[];\n", "  carpetAreas: MapZone[];\n  seenRugs: MapZone[];\n"))
sub("server/map/legacy.ts", ("    carpetAreas,\n    carpetFlagsPresent:", "    carpetAreas,\n    seenRugs: carpetsFromFlags ? [] : flaggedCarpets ?? [],\n    carpetFlagsPresent:"))
sub("server/app.ts", ("    carpetAreas: map.carpetAreas,\n", "    carpetAreas: map.carpetAreas,\n    seenRugs: map.seenRugs ?? [],\n"))
# Two more kinds of areas on the map, see shared/areas.ts. LocalRock Web reads the removed ones, but can't change them, and doesn't know those under furniture. The number
# in front of each area says who made it.
sub("shared/map.ts", ("  eraserZones: MapZone[];\n", "  eraserZones: MapZone[];\n  /** Where it lowers its tower to get under furniture (legacy block 52). */\n  lowZones?: MapZone[];\n"))
sub("shared/api.ts", ("  eraserZones: MapZone[];\n", "  eraserZones: MapZone[];\n  lowZones: MapZone[];\n"))
sub("server/app.ts", ("    eraserZones: map.eraserZones,\n", "    eraserZones: map.eraserZones,\n    lowZones: map.lowZones ?? [],\n"))
sub("server/map/legacy.ts",
    ("  let eraserZones: MapZone[] = [];\n", "  let eraserZones: MapZone[] = [];\n  let lowZones: MapZone[] = [];\n"),
    ("        eraserZones = parseEraserZones(bytes, off, blockHeaderLen, blockDataLen);\n        break;\n",
     "        eraserZones = parseEraserZones(bytes, off, blockHeaderLen, blockDataLen);\n        break;\n      case 52:\n"
     "        lowZones = parseEraserZones(bytes, off, blockHeaderLen, blockDataLen);\n        break;\n"),
    ("      kind: 'ERASER',\n", "      kind: 'ERASER', flags: b[p - 4]!,\n"),
    ("    eraserZones,\n    furnitureBlocks,\n", "    eraserZones,\n    lowZones,\n    marks: marksFrom(marked),\n    furnitureBlocks,\n"),
    ("import { parseObstacles, ", "import { MARK_BLOCKS, marksFrom, type MarkBlocks } from '../marks.js';\nimport { parseObstacles, "),
    ("  const unmodeled = new Set<number>();\n", "  const unmodeled = new Set<number>();\n  const marked: MarkBlocks = new Map();\n"),
    ("    if (type === BLOCK_DIGEST) break;\n", "    if (type === BLOCK_DIGEST) break;\n    if (MARK_BLOCKS.has(type)) marked.set(type, { data: bytes.subarray(body, body + blockDataLen), count: entryCount(bytes, off, blockHeaderLen, blockDataLen) });\n"))
# What it marks on its map by itself, see shared/marks.ts.
sub("shared/map.ts", ("  lowZones?: MapZone[];\n", "  lowZones?: MapZone[];\n  /** Where it got stuck, drops, dirt and what isn't a carpet (legacy blocks 19, 29, 30, 42, 43, 45). */\n  marks?: MapMarks;\n"))
sub("shared/api.ts", ("  lowZones: MapZone[];\n", "  lowZones: MapZone[];\n  marks: MapMarks;\n"))
for path in ("shared/map.ts", "shared/api.ts"):
    sub(path, ("import type { MapObstacle, PatrolPoint } from './obstacles.js';\n", "import type { MapMarks } from './marks.js';\nimport type { MapObstacle, PatrolPoint } from './obstacles.js';\n"))
sub("server/app.ts", ("    lowZones: map.lowZones ?? [],\n", "    lowZones: map.lowZones ?? [],\n    marks: marksOf(map),\n"),
    ("import type { ParsedMap } from '../shared/map.js';\n", "import type { ParsedMap } from '../shared/map.js';\nimport { marksOf } from '../shared/marks.js';\n"))
# Why it drives to its dock in the middle of a clean: 4 = to empty its dust, anything else = to wash its mops.
sub("shared/codes.ts", ("  /** How far through the current job", "  /** `back_type` on the wire: why it's on its way to the dock. */\n  backType?: number;\n  /** How far through the current job"),
    ("  cleanPercent: 'clean_percent',\n", "  cleanPercent: 'clean_percent',\n  backType: 'back_type',\n"))
sub("server/vacuum/repository.ts",
    ("import { restrictionsMatch, sameZones } from '../../shared/verification.js';\n",
     "import { restrictionsMatch, sameZones } from '../../shared/verification.js';\nimport { AREA, areaParams, areaStop, areasOf, areasSaved, sameAreas, type AreaKind } from '../../shared/areas.js';\nimport { dirtOff, marksOf, rugsOff, rugsStop, sameDirt, sameSpot, stuckOff, type DirtSpot, type StuckSpot } from '../../shared/marks.js';\n"),
    ("  /** Split a room along A-B (robot mm);", """  /** One change to what the vacuum keeps with its map. Like the other map edits it counts once a new map shows it. */
  private sendEdit(plan: (map: ParsedMap) => { stop: string | null; send: (mapIndex: number) => { method: string; params: Parameters<VacuumSession['sendCommandRaw']>[1] }; done: (m: ParsedMap) => boolean } | null): Promise<void> {
    return this.editMutex.run(async () => {
      const edit = plan(this.editableMap());
      if (!edit) return;
      try { await this.fetchFloorMaps(); } catch { /* checked below */ }
      if (!this.floorMapsLoaded) throw new MapEditError("Couldn't read the robot's saved maps, so nothing was saved. Try again.");
      const index = saveMapIndex(this.floorMaps), problem = mapIndexBlocker(index) ?? edit.stop;
      if (problem) throw new MapEditError(problem);
      const { method, params } = edit.send(index!);
      await C.inEditSession(this.deps.session, async () =>
        C.requireApplied(await this.deps.session.sendCommandRaw(method, params, { timeoutMs: C.MAP_EDIT_TIMEOUT_MS }), method));
      if (!(await this.awaitMap(edit.done))) throw new MapEditError(NOT_CONFIRMED);
    });
  }

  /** All areas of one kind, see shared/areas.ts. */
  saveAreas = (kind: AreaKind, areas: MapZone[]) => this.sendEdit((map) => sameAreas(areas, areasOf(map, kind)) ? null
    : { stop: areaStop(kind, areas, map), send: (i) => ({ method: AREA[kind].method, params: areaParams(kind, areas, i) }), done: (m) => areasSaved(kind, areas, areasOf(m, kind)) });

  /** What it marked by itself and a person knows better, see shared/marks.ts. Something that's gone from the map already needs no command. */
  ignoreStuck = (spot: StuckSpot) => this.sendEdit((map) => { const has = (m: ParsedMap) => marksOf(m).stuck.some((s) => sameSpot(s, spot)); return has(map) ? { stop: null, send: (i) => stuckOff(spot, i), done: (m) => !has(m) } : null; });
  ignoreDirt = (dirt: DirtSpot) => this.sendEdit((map) => { const has = (m: ParsedMap) => marksOf(m).dirt.some((d) => sameDirt(d, dirt)); return has(map) ? { stop: null, send: (i) => dirtOff(dirt, i), done: (m) => !has(m) } : null; });
  saveNotRugs = (zones: MapZone[]) => this.sendEdit((map) => sameZones(zones, marksOf(map).notRugs) ? null
    : { stop: rugsStop(zones, marksOf(map).notRugs), send: (i) => rugsOff(zones, i), done: (m) => sameZones(zones, marksOf(m).notRugs) });

  /** Split a room along A-B (robot mm);"""))
# After an update of VacMITM, browsers must not go on with an old more.html whose files are gone.
sub("server/http.ts", ("      if (path.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache');\n", "      if (path.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');\n"))
# Live while it drives. The map was asked for every 8 seconds and the battery every 5, and only while somebody looks. Now it's about 1 and 2.5, and a clean that
# starts wakes the map at once instead of after up to a minute. So that this is not too much for a phone, our page gets only what changed (steps.ts).
sub("server/vacuum/repository.ts",
    ("const STATUS_POLL_MS = 5_000;",
     "const STATUS_POLL_MS = 2_500;"),
    ("const MAP_FAST_POLL_MS = 8_000;",
     "const MAP_FAST_POLL_MS = 1_000;"),
    ("          const state = this.status.state;\n          await sleep(!loaded ? MAP_RETRY_MS : state !== undefined && ACTIVE_STATES.has(state) ? MAP_FAST_POLL_MS : MAP_IDLE_POLL_MS, ctrl.signal);\n",
     "          const active = () => this.status.state !== undefined && ACTIVE_STATES.has(this.status.state);\n          if (!loaded) await sleep(MAP_RETRY_MS, ctrl.signal);\n          else if (active()) await sleep(MAP_FAST_POLL_MS, ctrl.signal);\n          // It rests. As soon as it starts, the map is asked for again.\n          else for (let ms = 0; ms < MAP_IDLE_POLL_MS && !active(); ms += 500) await sleep(500, ctrl.signal);\n"))
sub("server/http.ts",
    ("import { WebSocketServer",
     "import { Steps } from './steps.js';\nimport { WebSocketServer"),
    ("    const onMessage = (msg: ServerMessage) => {\n",
     "    const stepped = new Set<string>(), steps = new Steps();\n    const onMessage = (msg: ServerMessage) => {\n"),
    ("(msg.t === 'map' && !watching.has(msg.duid))) return;\n",
     "(msg.t === 'map' && !watching.has(msg.duid))) return;\n      if (msg.t === 'map' && stepped.has(msg.duid)) return sendMsg(steps.next(msg.duid, msg.map) as ServerMessage);\n"),
    ("          const map = repo.map();\n          sendMsg({ t: 'map', duid: msg.duid, map: map ? toMapDto(map, repo.snapshot().mapVersion) : null });\n",
     "          const map = repo.map(), dto = map ? toMapDto(map, repo.snapshot().mapVersion) : null;\n          if ((msg as { steps?: unknown }).steps === true) stepped.add(msg.duid);\n          sendMsg((stepped.has(msg.duid) ? steps.next(msg.duid, dto, true) : { t: 'map', duid: msg.duid, map: dto }) as ServerMessage);\n"),
    ("          watching.delete(msg.duid);\n",
     "          watching.delete(msg.duid); stepped.delete(msg.duid);\n"))

# Per room the vacuum also keeps how often it goes over it, and whether it vacuums first and then mops. LocalRock Web left both out, and what it left out was lost
# with every save. Now they stay, together with whatever else the vacuum has there.
sub("shared/codes.ts", ("  segment: number;\n  fanPower: number;\n  waterBoxMode: number;\n  mopMode: number;\n}\n",
    "  segment: number;\n  fanPower: number;\n  waterBoxMode: number;\n  mopMode: number;\n  /** How often, and 1 for vacuuming first and then mopping. Only from vacuums that keep them. */\n  repeat?: number;\n  seqType?: number;\n"
    "  /** What else the vacuum has for this room. It goes back as it came. */\n  more?: Record<string, unknown>;\n}\n"))
sub("server/vacuum/commands.ts",
    ("  return modes.map((m) => ({ fan_power: m.fanPower, mop_mode: m.mopMode, segment: m.segment, water_box_mode: m.waterBoxMode }));\n",
     "  return modes.map((m) => ({\n    ...(m.more as Record<string, JsonValue> | undefined), fan_power: m.fanPower, mop_mode: m.mopMode, segment: m.segment, water_box_mode: m.waterBoxMode,\n"
     "    ...(m.repeat !== undefined && { repeat: m.repeat }), ...(m.seqType !== undefined && { seq_type: m.seqType }),\n  }));\n"),
    ("    out.push({ segment, fanPower, waterBoxMode, mopMode });\n",
     "    const { segment: _s, fan_power: _f, water_box_mode: _w, mop_mode: _m, repeat, seq_type, ...more } = e as Record<string, unknown>;\n    const often = asInt(repeat), order = asInt(seq_type);\n"
     "    out.push({ segment, fanPower, waterBoxMode, mopMode, ...(often !== null && { repeat: often }), ...(order !== null && { seqType: order }), ...(Object.keys(more).length > 0 && { more }) });\n"),
    ("normalizeWaterMode(m.waterBoxMode) ?? m.waterBoxMode}:${m.mopMode}`;\n", "waterOf(m.waterBoxMode) ?? m.waterBoxMode}:${m.mopMode}:${m.repeat ?? 1}:${m.seqType ?? 0}`;\n"),
    ("import { FanPower, WaterBoxMode, isCustomizeModeSet, isSmartModeSet, mapNameBlocker, normalizeWaterMode, type RoomCleanMode } from '../../shared/codes.js';\n",
     "import { FanPower, WaterBoxMode, isCustomizeModeSet, isSmartModeSet, mapNameBlocker, type RoomCleanMode } from '../../shared/codes.js';\nimport { waterOf } from '../../shared/levels.js';\n"),
    # Off, after washing, or at a set time (2). Another length must not turn the set time off.
    ("  body['status'] = enabled ? 1 : 0;\n", "  body['status'] = !enabled ? 0 : reported?.['status'] === 2 ? 2 : 1;\n"))
# Some vacuums say in their abilities that they have these switches, but leave switch_status out of get_status. The same bits then stand in
# common_switch_status, in the answer to get_offline_map_status. Writing stays the same and is read back, so a wrong guess shows as "didn't keep that setting".
sub("server/vacuum/repository.ts",
    ("    const parsed = parseFeatureReply(d, resp.result);\n",
     "    let parsed = parseFeatureReply(d, resp.result);\n"
     "    if (!parsed && !resp.error && d.readKey === 'switch_status') {\n"
     "      const other = await this.deps.session.sendCommand('get_offline_map_status').catch(() => null), got = other && !other.error ? parseFeatureReply({ ...d, readKey: 'common_switch_status' }, other.result) : null;\n"
     "      if (got) parsed = { ...got, key: d.readKey };\n"
     "    }\n"))
sub("server/vacuum/repository.ts",
    ("  saveRoomCleanModes(modes: RoomCleanMode[]): Promise<void> {\n",
     "  saveRoomCleanModes(next: RoomCleanMode[]): Promise<void> {\n    // What a page doesn't know about stays as the vacuum has it.\n    const modes = next.map((m) => { const { repeat, seqType, more } = this.roomCleanModes.find((x) => x.segment === m.segment) ?? {}; return { ...(repeat !== undefined && { repeat }), ...(seqType !== undefined && { seqType }), ...(more && { more }), ...m }; });\n"),
    ("      mopDrying: dryStatus === null ? null : dryStatus === 1,\n", "      mopDrying: dryStatus === null ? null : dryStatus !== 0,\n"))

# Options of the vacuum that LocalRock Web doesn't have yet, in the same form as its own. The names and numbers are those Roborock's app uses.
sub("shared/features.ts",
    ("  robotSetting('follow_low_obstacles',", """  robotSetting('remove_mop', 'Auto-detach mops', 'Leaves the mops in the dock when it only vacuums', 80, 'FLOOR', 'enable_remove_mop_status'),
  robotSetting('under_furniture', 'Under-furniture cleaning', 'Lowers its laser tower to get under furniture', 79, 'FLOOR', 'lds_lifting_switch'),
  robotSetting('high_pile_carpet', 'High-pile carpets', 'Raises its body on carpets with long fibers', 75, 'CARPET', 'long_haired_carpet_clean_status'),
  def({
    id: 'mop_again', title: 'Automatic re-mopping', description: 'Washes the mop and mops very dirty spots again', bit: 34,
    getMethod: 'get_status', setMethod: 'app_set_dirty_replenish_clean_status', section: 'FLOOR', readKey: 'switch_status', readMask: 0x10, write: 'STATUS',
  }),
  def({
    id: 'carpet_cross', title: 'Only cross carpets', description: 'Drives over carpets to get somewhere, without cleaning them', bit: 49,
    getMethod: 'get_status', setMethod: 'app_set_cross_carpet_cleaning_status', section: 'CARPET', readKey: 'switch_status', readMask: 0x20, write: 'STATUS',
  }),
  def({
    id: 'offline_map', title: 'Position with an empty battery', description: 'Shows where it stopped when its battery ran out', bit: 14,
    getMethod: 'get_offline_map_status', setMethod: 'set_offline_map_status', section: 'ROBOT', readKey: 'common_switch_status', readMask: 0x1, write: 'STATUS',
  }),
  robotSetting('follow_low_obstacles',"""),
    ("bit: 112, getMethod: 'get_auto_delivery_cleaning_fluid', setMethod: 'set_auto_delivery_cleaning_fluid', section: 'DOCK' }),",
     "bit: 112, getMethod: 'get_auto_delivery_cleaning_fluid', setMethod: 'set_auto_delivery_cleaning_fluid', section: 'DOCK', write: 'STATUS',\n    choices: [{ value: 0, label: 'Off' }, { value: 1, label: 'Standard' }, { value: 3, label: 'High Volume' }] }),"))

# A way back from LocalRock Web's own screens.
sub("web/src/App.tsx", ("      <div className=\"main\">\n        <Banners />\n",
    "      <div className=\"main\">\n        <a href=\"./\" className=\"btn ghost sm\" style={{ alignSelf: 'flex-start', margin: '8px 12px 0' }}>Back to Map &amp; cleaning</a>\n        <Banners />\n"))
print("patched")
