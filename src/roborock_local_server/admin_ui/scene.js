// Shared by the dashboard and Map & cleaning, so a vacuum looks and moves the same on both.
// ---- The moving picture of a vacuum and its dock ----
// Each picture is a canvas, put together from still ones: the empty dock, the parts of it that stand in front of the vacuum, the vacuum
// inside the dock, and a sheet with the vacuum seen from 96 sides. They were made for this project with one fixed camera, so a place on
// the floor can be turned into a place in the picture. x runs along the front of the dock and z from the dock to the viewer. The dock is
// about 3.5 wide, and a vacuum facing the viewer has yaw 0.
const Scene = (() => {
  "use strict";
  const PICTURES = 2; // count up when the files in admin_ui/pictures change, so browsers fetch them again
  // The looks: which vacuum stands in the dock, how far inside (z) and how high (lift), and where the dock's light is.
  const LOOKS = {
    edge: {bot: "flat-white", lamp: [0, 1.6, .87]},
    "edge-black": {bot: "flat-black", lamp: [0, 1.6, .87]},
    saros: {bot: "saros", lamp: [0, 1.62, .66]},
    "saros-glass": {bot: "saros", lamp: [0, 1.62, .66]},
    s8max: {bot: "s8-black", lamp: [0, 1.62, .66]},
    curv: {bot: "tower-white", lamp: [0, 2.02, 1.16]},
    qrevo: {bot: "tower-black", lamp: [0, 2.0, .79]},
    s8pro: {bot: "s8-white", lamp: [0, 2.72, .40]},
    s7max: {bot: "s8-black", lamp: [0, 2.22, .39]},
    plus: {bot: "tower-black", z: .68, lift: 0, lamp: [0, 2.86, -1.12]},
    charger: {bot: "s7-white", low: true, z: .02, lift: 0, lamp: [.62, 1.22, -1.77]},
  };
  const DOCK = [.2, .22, 3.65, 3.3], BOT = [2.42, 1.3], SIDES = 96, COLUMNS = 12, ROWS = 8, TAU = Math.PI * 2; // middle and half size of the dock's picture, half size of the vacuum's

  // The camera the pictures were made with: from a place in the room to a place in the picture, and how large things are there.
  const project = (() => {
    const side = 24 * Math.PI / 180, up = 17 * Math.PI / 180, far = 45, at = [0, 2, .2];
    const eye = [at[0] + far * Math.sin(side) * Math.cos(up), at[1] + far * Math.sin(up), at[2] + far * Math.cos(side) * Math.cos(up)];
    const f = at.map((value, i) => (value - eye[i]) / far), n = Math.hypot(f[2], f[0]), r = [-f[2] / n, 0, f[0] / n];
    const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    return (x, y, z) => { const p = [x - eye[0], y - eye[1], z - eye[2]], k = far / dot(p, f); return [dot(p, r) * k, dot(p, u) * k, k]; };
  })();
  const NEAR_SIZE = project(0, .45, .55)[2]; // the vacuum's pictures were made at this distance

  const loaded = {};
  // Loads a picture once for the whole page. A phone that just woke up or changed networks can lose a request, or wait for it forever.
  // So one that failed or takes too long is tried again a few times, a little later each time.
  const picture = (name) => loaded[name] ??= new Promise((done) => {
    let tries = 0;
    const load = () => {
      const image = new Image(), again = () => { clearTimeout(late); image.onload = image.onerror = null; if (++tries < 5) setTimeout(load, 400 * tries); else { delete loaded[name]; done(null); } };
      const late = setTimeout(again, 12000 + 8000 * tries);
      image.onload = () => {
        clearTimeout(late);
        // Unpacked ahead of time so the first drive doesn't stutter. It isn't needed for drawing, so nobody waits long for it.
        Promise.race([image.decode().catch(() => {}), new Promise((soon) => setTimeout(soon, 700))]).then(() => done(image));
      };
      image.onerror = again;
      image.src = `/admin/pictures/${name}.webp?${PICTURES}${tries ? `&try=${tries}` : ""}`;
    };
    load();
  });

  const calm = matchMedia("(prefers-reduced-motion: reduce)"); // then the picture stands still and only changes with the state
  const ease = (t) => t * t * (3 - 2 * t), clamp = (value, low, high) => Math.min(high, Math.max(low, value));
  const turn = (from, to) => { const d = ((to - from) % TAU + TAU) % TAU; return d > Math.PI ? d - TAU : d; }; // the short way round
  const FLOOR = ["cleaning", "paused", "problem"]; // what it does out on the floor. While "returning" it's on its way in.
  const GREEN = [74, 205, 134], BLUE = [120, 175, 255], AMBER = [240, 170, 60], GREY = [150, 155, 165];

  return class {
    static LOOKS = LOOKS;
    static KIT = {project, picture, BOT, SIDES, COLUMNS, ROWS, NEAR_SIZE}; // for other pictures with the same vacuum, like the one of the carpet settings
    // mode is one of: docked, charging, updating, cleaning, paused, returning, problem (stuck on the floor), trouble (a problem on the dock),
    // offline (nobody knows, so nothing moves) and none (an empty dock).
    constructor() {
      this.canvas = document.createElement("canvas");
      this.canvas.setAttribute("role", "img");
      this.box = document.createElement("div");
      this.box.className = "scene";
      this.box.append(this.canvas);
      this.ctx = this.canvas.getContext("2d");
      Object.assign(this, {mode: "", home: .55, pose: {x: 0, z: .55, yaw: 0}, plan: [], zoom: 0, time: 0, seen: true, running: false, drawnAt: 0});
      new ResizeObserver(() => { this.size(); this.draw(); }).observe(this.canvas);
      new IntersectionObserver((entries) => { this.seen = entries.at(-1).isIntersecting; this.wake(); }).observe(this.canvas);
      document.addEventListener("visibilitychange", () => this.wake());
      calm.addEventListener("change", () => { const mode = this.mode; this.mode = ""; if (mode) this.set(mode); });
    }
    size() {
      const {width, height} = this.canvas.getBoundingClientRect(), sharp = Math.min(2, devicePixelRatio || 1);
      if (!width || !height) return; // on a page that isn't open right now
      this.canvas.width = Math.round(width * sharp);
      this.canvas.height = Math.round(height * sharp);
    }
    // Shows a vacuum: how it looks, what it's doing, and the same in words for a screen reader. Does nothing when nothing changed.
    show(look, mode, label) {
      if (this.canvas.getAttribute("aria-label") !== label) this.canvas.setAttribute("aria-label", label);
      this.box.classList.toggle("offline", mode === "offline");
      if (look !== this.wanted) this.look(look);
      if (mode !== this.mode) this.set(mode);
      return this.box;
    }
    async look(name) {
      const look = LOOKS[name], docked = this.docked;
      this.wanted = name;
      this.home = look.z ?? .55;
      if (docked) this.pose.z = this.home;
      // The dock with the vacuum in it is small and comes first. The sheet with all the sides is twenty times as large, so it's only waited for when the vacuum is out on the floor.
      const stills = [`${name}-dock`, `${name}-front`, `${name}-in`].map(picture), sheet = picture(`r-${look.bot}`), parts = await Promise.all(stills);
      if (this.wanted !== name) return; // another one was asked for meanwhile
      this.shape = look;
      [this.dockPicture, this.frontPicture, this.insidePicture] = parts;
      this.sheet = null;
      this.canvas.classList.toggle("ready", Boolean(parts[0]));
      this.draw();
      const sides = await sheet;
      if (this.wanted !== name) return;
      this.name = name;
      this.sheet = sides;
      if (!sides || parts.includes(null)) this.wanted = ""; // the server didn't answer, so ask again with the next refresh
      this.draw();
      this.wake(); // it only drives off once it can be seen from all sides
    }
    get docked() { return Math.abs(this.pose.z - this.home) < .01 && Math.abs(this.pose.x) < .01; }

    // Plans the way to a new state as a list of legs. When the page just opened, or without motion, the vacuum is put there at once.
    set(mode) {
      const first = !this.mode || this.mode === "none", pose = this.pose, floor = FLOOR.includes(mode), leg = (kind, to) => this.plan.push({kind, to});
      this.mode = mode;
      this.plan = [];
      if (mode === "offline") { /* it stays where it was seen last */ }
      else if (first || calm.matches) {
        Object.assign(pose, floor ? {x: 1.6, z: 4.7, yaw: .9} : mode === "returning" ? {x: 0, z: calm.matches ? 3.6 : 4.6, yaw: 0} : {x: 0, z: this.home, yaw: 0});
        this.zoom = floor || mode === "returning" ? 1 : 0;
        if (!calm.matches && mode === "cleaning") this.plan.push({kind: "lanes", ready: true, way: 2});
        if (!calm.matches && mode === "returning") leg("creep");
      } else if (floor) {
        if (pose.z < 4.4) { pose.x = 0; leg("drive", [0, 4.5]); }
        if (mode === "cleaning") leg("lanes"); else if (this.plan.length) leg("face", .7);
      } else if (!this.docked) {
        const lined = Math.abs(pose.x) < .01 && Math.abs(turn(pose.yaw, 0)) < .01;
        if (pose.z > 4.2 && !lined) { leg("aim", [0, 4.6]); leg("drive", [0, 4.6]); leg("face", 0); }
        if (mode === "returning") leg("creep"); else { leg("drive", [0, this.home]); leg("arrive"); }
      }
      this.draw();
      this.wake();
    }
    // Cleaning goes in lanes: along the front, a tight turn, and back. Where it is after driving this far.
    lane(way) {
      const left = -.7, right = 3.9, front = 4.55, r = .42, line = right - left, bend = Math.PI * r;
      let s = way % (2 * line + 2 * bend);
      if (s < line) return [left + s, front, TAU / 4];
      s -= line;
      if (s < bend) return [right + r * Math.sin(s / r), front + r - r * Math.cos(s / r), TAU / 4 - s / r];
      s -= bend;
      if (s < line) return [right - s, front + 2 * r, -TAU / 4];
      s -= line;
      return [left - r * Math.sin(s / r), front + r + r * Math.cos(s / r), -TAU / 4 - s / r];
    }
    // Moves everything on by dt seconds.
    step(dt) {
      const pose = this.pose, leg = this.plan[0];
      this.time += dt;
      this.zoom += (this.wide - this.zoom) * (1 - Math.exp(-dt * 1.7));
      if (!leg) return;
      const part = (seconds) => { leg.t = Math.min(1, (leg.t || 0) + dt / seconds); if (leg.t === 1) this.plan.shift(); return ease(leg.t); };
      if (leg.kind === "drive") { // in a straight line, forwards or in reverse
        leg.from ??= [pose.x, pose.z];
        const [x, z] = leg.from, e = part(Math.max(.4, Math.hypot(leg.to[0] - x, leg.to[1] - z) / 1.5));
        pose.x = x + (leg.to[0] - x) * e;
        pose.z = z + (leg.to[1] - z) * e;
      } else if (leg.kind === "face" || leg.kind === "aim") { // turns on the spot, to a side or towards a place
        if (leg.from === undefined) {
          const dx = leg.kind === "aim" ? leg.to[0] - pose.x : 0, dz = leg.kind === "aim" ? leg.to[1] - pose.z : 0;
          leg.from = pose.yaw;
          leg.by = leg.kind === "face" ? turn(pose.yaw, leg.to) : Math.hypot(dx, dz) < .1 ? 0 : turn(pose.yaw, Math.atan2(dx, dz));
        }
        pose.yaw = leg.from + leg.by * part(Math.max(.25, Math.abs(leg.by) / 1.9));
      } else if (leg.kind === "lanes") {
        if (!leg.ready) { // first onto the lane
          leg.ready = true;
          this.plan.unshift({kind: "aim", to: [pose.x + .6, 4.55]}, {kind: "drive", to: [clamp(pose.x + .6, 0, 3), 4.55]}, {kind: "face", to: TAU / 4});
          return;
        }
        leg.speed = Math.min(1.15, (leg.speed || 0) + dt * .9);
        leg.way = (leg.way ?? pose.x + .7) + leg.speed * dt;
        [pose.x, pose.z, pose.yaw] = this.lane(leg.way);
      } else if (leg.kind === "creep") { // slowly backwards, and it waits before the dock until the vacuum says it's there
        pose.z += (2.3 - pose.z) * (1 - Math.exp(-dt / 6));
        if (pose.z < 2.35) this.plan.shift();
      } else { Object.assign(pose, {x: 0, z: this.home, yaw: 0}); this.plan.shift(); }
    }
    get wide() { return this.pose.z > 1.6 || FLOOR.includes(this.mode) ? 1 : 0; } // 1 shows more of the floor, 0 is close to the dock
    get moving() { return this.plan.length > 0 || Math.abs(this.zoom - this.wide) > .004; }
    get blinking() { return ["charging", "updating", "problem", "trouble"].includes(this.mode); }
    // Runs only while someone can see it and something moves. A light alone needs fewer pictures a second than a drive.
    wake() {
      if (this.running || !this.seen || document.hidden || !this.name || !this.mode) return;
      if (calm.matches) { this.zoom = this.wide; this.draw(); return; }
      this.running = true;
      let last = performance.now();
      const tick = (now) => {
        if (!this.seen || document.hidden || calm.matches) { this.running = false; return; }
        const moving = this.moving;
        if (moving || now - this.drawnAt > 45) {
          this.step(clamp((now - last) / 1000, 0, .05));
          last = this.drawnAt = now;
          this.draw();
        }
        if (this.moving || this.blinking) requestAnimationFrame(tick); else this.running = false;
      };
      requestAnimationFrame(tick);
    }
    draw() {
      const {ctx, canvas: {width, height}, pose, shape} = this;
      ctx.clearRect(0, 0, width, height);
      if (!this.dockPicture || !width || !this.mode) return;
      // The window onto the scene, as its middle and half its height: close while on the dock, wider while driving. A lone charger is much smaller.
      const [near, far] = shape.low ? [[-.1, -1.2, 2.3], [0, -1.5, 4]] : [[.06, .14, 3.45], [.05, -.72, 4.12]], z = ease(clamp(this.zoom, 0, 1));
      const [midX, midY, half] = near.map((value, i) => value + (far[i] - value) * z), k = height / (2 * half), X = (x) => width / 2 + (x - midX) * k, Y = (y) => height / 2 - (y - midY) * k;
      const put = (image, x, y, halfWidth, halfHeight, cut) => { if (image) ctx.drawImage(image, ...(cut || [0, 0, image.width, image.height]), X(x - halfWidth), Y(y + halfHeight), 2 * halfWidth * k, 2 * halfHeight * k); };
      ctx.imageSmoothingQuality = "high";
      put(this.dockPicture, ...DOCK);
      if (this.mode !== "none") {
        const lift = (shape.lift ?? .12) * (1 - ease(clamp((pose.z - 1.9) / 1.6, 0, 1))), [x, y, size] = project(pose.x, .45 + lift, pose.z), s = size / NEAR_SIZE, away = ease(clamp((pose.z - this.home) / 1.7, 0, 1));
        if (away > 0 && this.sheet) { // two neighboring sides, blended
          const w = this.sheet.width / COLUMNS, h = this.sheet.height / ROWS, at = ((pose.yaw / TAU) % 1 + 1) % 1 * SIDES, side = Math.floor(at) % SIDES, mix = at - Math.floor(at);
          const from = (n) => put(this.sheet, x, y - .05 * s, BOT[0] * s, BOT[1] * s, [n % COLUMNS * w, Math.floor(n / COLUMNS) * h, w, h]);
          from(side);
          if (mix > .03) { ctx.globalAlpha = mix; from((side + 1) % SIDES); }
        }
        if (away < 1 || !this.sheet) { ctx.globalAlpha = this.sheet ? 1 - away : 1; put(this.insidePicture, x, y - .05, ...BOT); } // in the dock's shade, and as a stand-in until the sheet is here
        ctx.globalAlpha = 1;
        if (pose.z < 3.2) put(this.frontPicture, ...DOCK);
      }
      this.light(X, Y, k);
    }
    // The small light: on the dock while all is well, on the vacuum when that has a problem.
    light(X, Y, k) {
      const {ctx, mode, pose, time} = this, onVacuum = mode === "problem" || mode === "trouble";
      if (mode === "offline") return;
      const color = onVacuum ? AMBER : mode === "updating" ? BLUE : mode === "none" ? GREY : GREEN;
      const power = mode === "none" ? .5 : calm.matches ? .8 : onVacuum ? (time % 1.4 < .8 ? 1 : .25) : mode === "charging" ? .72 + .28 * Math.sin(time * 2.1) : mode === "updating" ? .35 + .65 * Math.abs(Math.sin(time * 2.6)) : .8;
      const lift = this.docked ? this.shape.lift ?? .12 : 0, [x, y] = onVacuum ? project(pose.x + 1.22 * Math.sin(pose.yaw), .84 + lift, pose.z + 1.22 * Math.cos(pose.yaw)) : project(...this.shape.lamp);
      const px = X(x), py = Y(y), r = (this.shape.low ? .55 : .95) * k, glow = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
      for (const [stop, strength] of [[0, .42], [.35, .13], [1, 0]]) glow.addColorStop(stop, `rgba(${color},${strength * power})`);
      ctx.save();
      ctx.translate(px, py);
      ctx.transform(1, .13, 0, 1, 0, 0); // leans like the front of the dock
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.ellipse(0, 0, r, r * .55, 0, 0, TAU);
      ctx.fill();
      ctx.fillStyle = `rgba(${color.map((value) => Math.round(value + (255 - value) * .45))},${.35 + .65 * power})`;
      ctx.beginPath();
      if (onVacuum) ctx.ellipse(0, 0, .075 * k, .035 * k, 0, 0, TAU); else if (ctx.roundRect) ctx.roundRect(-.17 * k, -.024 * k, .34 * k, .048 * k, .024 * k); else ctx.rect(-.17 * k, -.024 * k, .34 * k, .048 * k); // iOS before 16 has no round ones
      ctx.fill();
      ctx.restore();
    }
  };
})();

// ---- What a vacuum looks like ----
// Models with the same kind of dock share a picture. The codes are the ones vacuums report, and one code can stand for several names:
// an a296 is sold as Qrevo Edge 3 Pro, Qrevo 3 Pro and Saros 20 Neo. A code that isn't here gets the first look.
const MODELS = {
  edge: "a294 a296",
  saros: "a279 a288 a307",
  "saros-glass": "a144 a147 a179 a232",
  curv: "a135 a156 a159 a185 a187 a197 a226 a245 a246 a298 a328",
  qrevo: "a75 a87 a101 a104 a117 a123 a168 a170 a199 a205 a21 a326",
  s8max: "a95 a97",
  s8pro: "a65 a70",
  s7max: "a30 a62",
  plus: "a125 a140 sc01 sc05 ss07 ss09",
  charger: "a08 a10 a15 a19 a27 a34 a38 a40 a51 a72 a73 s4 s5e s6",
};
const LOOK_OF = Object.fromEntries(Object.entries(MODELS).flatMap(([look, codes]) => codes.split(" ").map((code) => [code, look])));
// What the picture shows for a state code. What needs a person comes first. A full vacuum on its dock just stands there.
const ON_THE_WAY = {6: "returning", 15: "returning", 26: "returning", 6310: "returning", 3: "paused", 10: "paused", 8: "charging", 14: "updating"}; // the state codes, see DOING
const ON_THE_FLOOR = [1, 4, 5, 7, 11, 16, 17, 18, 29, 32, 6301, 6302, 6303, 6304, 6305, 6306, 6307, 6308, 6309];
const modeOf = (code, battery, trouble) => trouble ? code === 9 ? "trouble" : "problem" : code === 8 && battery === 100 ? "docked" : ON_THE_FLOOR.includes(code) ? "cleaning" : ON_THE_WAY[code] || "docked";
