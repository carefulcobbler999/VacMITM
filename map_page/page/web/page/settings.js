/* Settings: what the vacuum itself can be told, grouped by what a person wants. The list of groups is on the page around this one, here is the group that's open.
   Everything is saved the moment it changes. Only what this vacuum has and has answered gets a row. */
import { FEATURE_DEFS } from '../../shared/features.ts';
import { cameraModelSupport, cameraShowsEntry } from '../../shared/camera.ts';
import { isMatterSupported, isPetSearchSupported } from '../../shared/matter.ts';
import { isVoiceAssistantSupported, voiceLanguageName } from '../../shared/voice.ts';
import { $, esc, ic, opts, TAB, tab, part, GROUPS, sw, toast, ask, bare, clock } from './kit.js';
import { live, on, call, post, run, name, named } from './live.js';
import { can } from './how.js';
import { askPhotos, eye, onPhotos, setEye } from './photos.js';
import { onHere, renew, support, turnOff, turnOn } from './alerts.js';
import { dockCan, lookNow } from './map.js';
import { now } from './state.js';
import { SAYS, volumeSlide } from './picks.js';
import { offline, repaint, need, told, waiting, answerOf, shown, save, flush, paint, choice, toggle, pick, away, askingLine, option, setOption, rowsOf, via, LATER } from './dock.js';
import { floorsIn } from './edit.js';
import { placeRug, rugPicture } from './pictures.js';
import { way } from './fast.js';

const say = (action, args) => { const duid = live.duid; return () => call(action, args, duid); }, S = () => live.snap;
const group = (key, title, body, p = '') => body ? `<section data-key="${key}">${title ? `<h3>${title}</h3>` : ''}<div class="ds-card">${body}</div>${p ? `<p>${p}</p>` : ''}</section>` : '';

/* ---- The vacuum's own options: [card, title, what it does]. The titles are those of its own app, with a few plain words below. An option missing here still gets a row, in the words it comes with. ---- */
const WORDS = {
  cleaning_pattern: ['way', 'Cleaning Pattern', 'How it drives through a room.'], follow_ground_material: ['way', 'Clean along floor direction', 'Follows your floorboards.'],
  remove_mop: ['parts', 'Auto-Detach/Reinstall Mop Cloth Mounts', 'Leaves the mops in the dock when it only vacuums.'], under_furniture: ['parts', 'LiDAR Sensor Lowering', 'Lowers the tower on its top to get under furniture.'],
  right_brush_stretch: ['arms', 'FlexiArm Design Extended Cleaning', 'Stretches the side brush into corners.'], corner_mop_stretch: ['arms', 'FlexiArm Design Extended Mopping', 'Stretches the mop along edges.'], gap_deep_clean: ['arms', 'FlexiArm Design Extended Cleaning for Crevices', 'Under appliances and furniture.'],
  mop_again: ['dirt', 'Automatic Re-Mopping', 'Washes the mop and does dirty spots again.'], dirty_object_detect: ['dirt', 'Deep Cleaning for Heavy Dirt or Stains', 'Goes over them more than once.'],
  climbing_arms_high_sill: ['climb', 'Obstacle Crossing Assistance on Carpet', 'Uses its climbing arms on carpet.'], uncleaned_area_reminder: ['rest', 'Missed Spots Reminder', 'Tells you after each clean.'],
  carpet_first: ['carpet', 'Vacuum Carpet First', 'Leaves its mops in the dock and does the carpets first, then the rest.'], high_pile_carpet: ['carpet', 'Adaptive Lift', 'Lifts its body on long fibers when it does the carpets first.'], carpet_boost: ['carpet', 'Carpet Boost', 'Full suction as soon as it drives onto a carpet.'], carpet_deep_clean: ['carpet', 'Deep Carpet Cleaning', 'Goes over it crosswise. Takes longer.'],
  avoid_carpet_wires: ['carpet', 'Avoid cleaning wires and debris along carpet borders', 'Looks out for cables there.'], carpet_side_brush_lift: ['carpet', 'Lower side brush to clean carpet', 'Else it lifts the brush there.'], carpet_cross: ['', 'Cross'],
  collision_mode: ['near', 'Less Collision Mode'], avoid_collision: ['near', 'Less Collision Mode', 'Bumps into less, and may miss a few spots.'], follow_low_obstacles: ['near', 'Clean along low things', 'Follows the edge of things that lie flat on the floor.'],
  identify_furniture: ['ai', 'Furniture', 'Finds it and puts it on the map.'], identify_ground_material: ['ai', 'Floor types', 'Tells carpet from hard floor.'], pet_supplies_deep_clean: ['pet', 'Pet Area Deep Cleaning', 'Cleans extra around bowls and beds.'],
  voice_control_led: ['voice', 'Voice Assistant Indicator Light', 'Shows when it listens to you.'], full_duplex: ['voice', 'Listen while it talks', "You don't have to wait until it's done."],
  optimize_battery: ['power', 'Smart Charging', 'Charges to 80% first, then slowly to full.'], offline_map: ['safe', 'Offline Map', 'Shows where it stopped with an empty battery.'], water_leak_check: ['safe', 'Water leak check', 'Stops and tells you.']
};
const PLACE = { FLOOR: 'rest', CARPET: 'carpet', OBSTACLE: 'near', ROBOT: 'safe', BETA: 'ai' };
const CHOICES = {
  cleaning_pattern: [[0, 'Smart', 'Drives along the long side of each room.'], [1, 'Clean along floor direction', 'Follows your floorboards or tiles.'], [2, 'Mixed Pattern Cleaning', 'Crosses the lines of the last clean. This takes longer.']],
  collision_mode: [[1, 'High Coverage', 'Reaches more floor, and may touch things lightly.'], [2, 'Less Collision', 'Bumps into less, and may miss a few spots.']]
};
const ORDER = [...Object.keys(WORDS), ...FEATURE_DEFS.map(d => d.id).filter(id => !WORDS[id])], act = id => 'f-' + id, def = id => FEATURE_DEFS.find(d => d.id === id);
/* The rows of one card. What the dock does (section DOCK) stands on the Dock screen. */
const options = where => ORDER.filter(id => { const d = def(id); return d && d.section !== 'DOCK' && (WORDS[id]?.[0] ?? PLACE[d.section]) === where && option(id) !== null; }).map(id => {
  const d = def(id), [, title, small = ''] = WORDS[id] || ['', d.title, d.description], v = shown(id, option(id));
  if (!d.choices) return toggle(act(id), title, v, small);
  const list = CHOICES[id] || d.choices.map(c => [c.value, c.label, c.description]); return choice(act(id), title, list, v, list.find(c => c[0] === v)?.[2] || small);
}).join('');
/* A row that leads somewhere: to a screen of this page, or with out to one of LocalRock Web's own */
const leads = (key, title, small, to, out = false) => `<a class="set" data-key="${key}"${bare.on && out ? '' : ` href="${esc(to)}"`}><span><b>${title}</b><small>${small}</small></span>${ic('right')}</a>`;

/* ---- Sound ---- */
let mine = null, trouble = null;                                        // the language this page is putting on, and what went wrong with it
const FAIL = { SEND: "didn't take the new language.", DOWNLOAD: "couldn't download it. Try again later.", INSTALL: "couldn't put it on. Try again later.", TIMEOUT: "wasn't done after 5 minutes. Have a look again later." };
const packs = () => answerOf('voicePacks')?.got || null, going = () => { const i = S()?.voiceInstall; return !!i && !i.done && !i.failure; };
function voiceRow() {
  if (bare.on) return '<label class="set" data-key="voice"><span><b>Voice language</b></span><select><option></option></select></label>';
  const v = S().voice, i = S().voiceInstall, list = packs() || [], load = going(), cur = load ? i.sid : v.currentSid, title = p => p.title + (p.subTitle ? `, ${p.subTitle}` : ''), known = v.languageCode ? voiceLanguageName(v.languageCode) : '';
  if (v.currentSid === null && !known) return '';
  const text = load ? i.percent !== null ? `Downloading, ${i.percent}%` : 'Downloading. This can take a minute.' : (trouble?.duid === live.duid && trouble.text) || (list.length ? '' : waiting(['voicePacks']) ? 'Loading the languages…' : "The other languages come from the internet, and your server couldn't get them.");
  const all = list.some(p => p.id === cur) ? list : [{ id: cur ?? '', title: known || 'Other' }, ...list];
  return `<label class="set" data-key="voice"><span><b>Voice language</b><small aria-live="polite">${esc(text)}</small></span>${list.length ? `<select data-set="voice"${load ? ' disabled' : ''}>${all.map(p => `<option value="${esc(p.id)}"${p.id === cur ? ' selected' : ''}>${esc(title(p))}</option>`).join('')}</select>` : `<span class="soft">${esc(known)}</span>`}</label>`;
}
/* Tells when the language it was loading is on, or why not. */
function heardVoice() {
  const i = S()?.voiceInstall; if (!mine || !i || i.sid !== mine.sid || mine.duid !== live.duid || going()) return;
  if (i.done) toast(`${name()} speaks ${mine.title} now`); else if (i.failure) { trouble = { duid: live.duid, text: `${name()} ${FAIL[i.failure] || FAIL.INSTALL}` }; toast(trouble.text, true); } mine = null; repaint();
}

/* ---- What it leaves out in its quiet hours. The vacuum has a switch for each, 1 = left out. [title, the end of "In these hours it doesn't …", is it a thing here?] ---- */
const HELD = { resume: ["Don't go on after a recharge", 'go on cleaning after a recharge'], vol: ["Don't talk", 'talk'], led: ['Turn its lights off', 'light up'], dust: ["Don't empty the dust", 'empty its dust', () => dockCan().empty], dry: ["Don't dry the mop", 'dry its mop', () => dockCan().dry] };
const held = () => { const h = bare.on ? { resume: 0, vol: 0, led: 0, dust: 0, dry: 0 } : answerOf('quiet')?.got; return h ? Object.keys(HELD).filter(k => h[k] !== undefined && (HELD[k][2]?.() ?? true)).map(k => [k, shown('quiet-' + k, h[k])]) : []; };
function inQuiet() {
  const all = held(), no = all.filter(x => x[1]).map(([k]) => HELD[k][1]); if (!all.length) return `In these hours it doesn't ${dockCan().empty ? "empty its dust, and doesn't " : ''}go on cleaning after a recharge.`;   // older vacuums don't have the switches
  return no.length ? `In these hours it doesn't ${no.length > 1 ? no.slice(0, -1).join(', ') + ' or ' : ''}${no.at(-1)}.` : 'It leaves nothing out in these hours.';
}
const heldRows = () => bare.on || shown('quiet', SPAN.quiet.real())?.[0] === '1' ? held().map(([k, on]) => toggle('quiet-' + k, HELD[k][0], on)).join('') : '';

/* ---- Two times of day with a switch: "1 22:00 08:00" ---- */
const two = n => String(n).padStart(2, '0'), text = w => w ? `${+w.enabled} ${two(w.startHour)}:${two(w.startMinute)} ${two(w.endHour)}:${two(w.endMinute)}` : null;
const SPAN = {
  quiet: { title: 'Do Not Disturb Mode', real: () => text(S()?.dnd), set: 'setDnd', off: 'disableDnd', read: 'fetchDnd', say: isOn => isOn ? inQuiet() : 'It does everything at any hour.' },
  cheap: { title: 'Charging Mode', real: () => text(S()?.valley), set: 'setValley', off: 'disableValley', read: 'fetchValley', say: isOn => isOn ? 'Charges and dries only in these hours.' : 'Charges whenever it needs to.' }
};
const span = key => {
  const s = SPAN[key], v = bare.on ? '0  ' : shown(key, s.real()); if (!v) return ''; const [o, a, b] = v.split(' '), isOn = o === '1', time = (i, label, x) => `<label><span>${label}</span><input type="time" data-time="${key} ${i}" id="time-${key}-${i}" value="${x}"${isOn ? '' : ' disabled'} required></label>`;
  const hours = `<div class="ds-time">${time(1, 'From', a)}${time(2, 'to', b)}</div>`;
  if (key === 'cheap') return choice(key, s.title, [['0', 'Any Time'], ['1', 'Cheaper Hours']], o, s.say(isOn)) + (isOn ? `<div class="set ds-span" data-key="cheap-hours">${hours}</div>` : '');
  return `<div class="set ds-span" data-key="${key}"><span><b>${s.title}</b><small>${s.say(isOn || bare.on)}</small></span>${sw(key, isOn, s.title)}${hours}</div>`;
};
/* The quiet hours in a few words: "10:00 PM to 8:00 AM" */
const quietIs = () => { const [o, a, b] = (shown('quiet', SPAN.quiet.real()) || '0').split(' '), t = x => clock(...x.split(':').map(Number)); return bare.on ? '' : o === '1' ? `${t(a)} to ${t(b)}` : 'Off'; };
/* The server doesn't check whether the vacuum took these, so they are read back. */
function setSpan(key, v, pause = 0) {
  const s = SPAN[key], [o, a, b] = v.split(' '), n = t => t.split(':').map(Number), duid = live.duid;
  return save(key, v, async () => { await (o === '1' ? call(s.set, { startHour: n(a)[0], startMinute: n(a)[1], endHour: n(b)[0], endMinute: n(b)[1] }, duid) : call(s.off, {}, duid)); await call(s.read, {}, duid); if (key === 'quiet') await via('quiet')().catch(() => {}); }, () => { const r = s.real(); return o === '0' && r?.[0] === '0' ? v : r; }, { pause });
}
document.addEventListener('change', e => {
  const [key, i] = (e.target.dataset?.time || '').split(' '); if (!key) return; const v = shown(key, SPAN[key].real()).split(' ');
  if (!e.target.value) return repaint(); v[i] = e.target.value;
  if (v[1] === v[2]) { toast('Pick two different times', true); e.target.value = shown(key, SPAN[key].real()).split(' ')[i]; return; }
  setSpan(key, v.join(' '), 1200);                                    // someone may still be typing the minutes
});
document.addEventListener('focusout', e => { if (e.target.dataset?.time) { flush(); setTimeout(repaint); } });

/* ---- Carpets and mop ---- */
/* value: [name, what it does, name on its button, drawing] */
const CARPET = [[1, 'Vacuum Carpet Only', 'Only vacuums the carpet, so it stays dry.', 'Vacuum Only', 'swirl'], [0, 'Avoid Carpet', 'Drives around carpets.', 'Avoid Carpet', 'nogo'], ['cross', 'Cross', "Drives over carpets only when it has to, and doesn't clean them.", 'Cross', 'cut'], [2, 'Vacuum and Mop', 'Keeps the mop down, so carpets get wet.', 'Vac & Mop', 'drop2']];
/* Only crossing them is a switch of its own on the vacuum, which counts more than the others. */
const carpetIs = () => option('carpet_cross') ? 'cross' : S()?.robotSettings.carpetMode;
/* Its two halves: the picture with what it does, and the four round buttons. On its own page the first stands above the card, in the first-time setup both are in it. */
function carpetParts() {
  if (!answered('carpet') || !can().mop) return null; const real = carpetIs(), v = bare.on ? null : shown('carpet', real), some = option('carpet_cross') === null ? CARPET.filter(c => c[0] !== 'cross') : CARPET;
  /* The server doesn't take this one, so it can be left but not chosen. */
  const list = real === 3 || v === 3 ? [...some, [3, 'Lift as needed', "Lifts the mop when it's needed. This was set in another app: once you pick something else, you can't pick it here again.", 'As needed', 'up']] : some, is = list.find(c => c[0] === v);
  return [`${rugPicture(is?.[0] ?? 1)}<span><b>${is?.[1] || 'On a carpet'}</b><small aria-live="polite">${is?.[2] || ''}</small></span>`, `<div class="way4" role="radiogroup" aria-label="On a carpet">${list.map(([k, , , name, icon]) => `<button role="radio" aria-checked="${k === v}" tabindex="${k === (is ? v : 1) ? 0 : -1}" data-do="carpet" data-v="${k}"${bare.on ? ' disabled' : ''}><i>${ic(icon)}</i>${esc(name)}</button>`).join('')}</div>`];
}
/** The same for More options on Clean, in one word each: { is, list }, or null */
export const carpetWays = () => !answered('carpet') || !can().mop ? null : { is: bare.on ? null : shown('carpet', carpetIs()), list: [[1, 'Vacuum'], [0, 'Avoid'], ...(option('carpet_cross') === null ? [] : [['cross', 'Cross']]), [2, 'Vac & Mop']] };
const carpetRow = () => { const p = carpetParts(); return p ? `<div class="set ways" data-key="carpet">${p.join('')}</div>` : ''; };
const carpetPage = () => { const p = carpetParts(), more = options('carpet'); return `${p ? `<div class="set ways top" data-key="carpet">${p[0]}</div>` : ''}<div class="ticks">${group('carpet', '', (p?.[1] || '') + more)}</div>`; };

/* ---- Alerts: which ones is kept on the server for everyone. Whether this device gets them is up to each device, see alerts.js ---- */
const KINDS = [['errors', 'It needs help', 'Stuck, or something is wrong.'], ['finished', 'It finished cleaning', ''], ['dock', 'The dock needs you', () => dockCan().wash ? 'Clean water empty, dirty water full, or no dust bag.' : 'The dust bag is missing, or something is stuck.']];
const NOT_HERE = { iphone: 'On an iPhone or iPad this works from the home screen. In Safari, tap Share, then Add to Home Screen, and open it from there. If it is there already, delete it and add it again.', denied: "This browser blocks alerts from this page. You can allow them in its settings.", https: "This works only when the page's address starts with https.", none: "This browser can't show alerts while the page is closed." };
let turning = false;   // the browser is asking the person, or the server is being told
function alerts() {
  const n = live.app?.notify; if (!n) return ''; const all = shown('enabled', n.enabled), can = support(), here = onHere(), off = live.connected && !bare.on ? '' : ' disabled';
  return `<fieldset data-key="alerts-all"${off}>${group('alerts', '', `${toggle('enabled', 'Alerts', all)}${!all ? '' : can === 'ok' ? toggle('push', 'On this device', here, turning ? 'One moment…' : 'Also while this page is closed.') : `<div class="set" data-key="push"><span><b>On this device</b><small>${NOT_HERE[can]}</small></span></div>`}`)}</fieldset><fieldset id="alert-kinds"${all && !off ? '' : ' disabled'}>${group('kinds', 'Tell me when', KINDS.filter(([k]) => k !== 'dock' || dockCan().empty || dockCan().wash).map(([k, t, s]) => toggle(k, t, shown(k, n[k]), typeof s === 'function' ? s() : s)).join(''),
    'These count for everyone who uses this server, except “On this device”. Alerts are encrypted on their way, so nobody else can read them.')}</fieldset>`;
}
on('alert', a => {
  toast(`${a.title}: ${a.body}`, a.alert);
});

/* ---- How the map is drawn. Kept in this browser, so every screen has its own choice, see fast.js ---- */
const DRAW = { auto: ['Automatic', () => way.tv ? 'This is an LG TV, so it uses the fast way.' : 'The fast way on an LG TV, the original on every other screen.'], original: ['Original', () => 'The way it has always been.'], fast: ['Fast', () => 'The graphics chip of this screen turns the map. Try it where the map moves in jerks.'] };
const mapHere = () => !way.offered ? '' : group('draw', '', `<div class="set tall" data-key="mapway"><span><b>How the map is drawn</b><small aria-live="polite">${way.why ? `The fast way didn't work on this screen, so you see the original. ${esc(way.why)}` : DRAW[way.want][1]()}</small></span><div class="ds-line">${opts('mapway', Object.entries(DRAW).map(([k, [name]]) => [k, name]), way.want, 'How the map is drawn', false)}</div></div>`, 'Both look the same. This counts for this screen only, your other phones and computers keep their own choice.');

/* ---- What LocalRock Web's own screens do. They open in more.html, each only when this vacuum has it. ---- */
const theirs = to => `more.html#/vac/${encodeURIComponent(S().duid)}/${to}`;
/** Which of these screens this vacuum has. The list of settings on the page around this one leaves out the others. */
export const screens = () => { const s = S(), bits = s?.newFeatureSet; return !s ? {} : { voice: isVoiceAssistantSupported(bits) && s.voice.enabled !== null, matter: isMatterSupported(bits), pet: isPetSearchSupported(bits) || ['careful', 'petPhotos'].some(k => eye(k) !== null) || option('pet_supplies_deep_clean') !== null }; };
const voiceCard = () => screens().voice ? toggle('assistant', 'Voice Assistant', shown('assistant', S().voice.enabled), 'Listens for “Hello Rocky” and does what you say.') + options('voice') + leads('talks', 'What you can say', 'All the voice commands, and what was said until now.', theirs('settings'), true) : options('voice');
const petCard = () => isPetSearchSupported(S().newFeatureSet) ? `<div class="set" data-key="pet"><span><b>Search for the Pet</b><small>Drives around and looks with its camera.</small></span><button class="btn" data-do="pet">Start</button></div>` : '';

/* The rows that the first-time setup shows too (setup.js) */
const volume = () => bare.on ? 0 : shown('volume', S().robotSettings.volume);
const soundRows = () => (answered('volume') ? `<div class="set tall" data-key="volume"><span><b id="l-volume">Volume</b><small data-says="volume">${bare.on ? '' : SAYS.volume(volume())}</small></span><div class="ds-line">${volumeSlide(volume())}<button class="btn" data-do="hear">Play a sound</button></div></div>` : '') + voiceRow();
const optionRow = id => { const v = option(id); return v === null || def(id)?.choices ? '' : toggle(act(id), WORDS[id][1], shown(id, v), WORDS[id][2] || ''); };
/* The camera's switches */
const EYES = { see: ['Reactive Obstacle Avoidance', 'Steers around cables, shoes and the like.'], careful: ['I Have Pets', 'Keeps away from them and stays quiet near them.'], photos: ['Obstacle Photos', 'You see them on the map.'], petPhotos: ['Pet Snaps', 'A photo when it meets one.'], light: ['Fill Light', "Turns on when it's dark, so its camera can see."] };
const eyeRow = k => eye(k) === null ? '' : toggle(k, EYES[k][0], eye(k), EYES[k][1]);
export const rows = { sound: soundRows, quiet: () => span('quiet'), carpet: carpetRow, pets: () => { askPhotos(); return eyeRow('careful') + optionRow('pet_supplies_deep_clean'); } };

/* ==== The screen ==== */
export const NEEDS = ['fetchRobotSettings', 'fetchDnd', 'quiet', 'fetchValley', 'fetchVoice', 'fetchFeatures'];
let opened = 0;
/* Volume, lock, light and carpet are asked one by one. One the vacuum didn't answer is left out, because its default would look like an answer. */
const answered = name => bare.on || told('fetchRobotSettings') && (answerOf('fetchRobotSettings')?.got || []).includes(name);
const led = () => answered('led') ? toggle('led', 'Button Lights', shown('led', S().robotSettings.ledEnabled), 'The light on top.') : '', lock = () => answered('lock') ? toggle('lock', 'Child Lock', shown('lock', S().robotSettings.childLock), 'The buttons on the vacuum stop working.') : '';
const camera = () => typeof RTCPeerConnection !== 'undefined' && (bare.on || cameraShowsEntry(cameraModelSupport(S().model))) ? window.parent.vacShell?.video?.() === false && !bare.on ? '<div class="set" data-key="camera"><span><b>Camera</b><small>Live video needs a server with a very short name. You choose that when you install the server.</small></span></div>' : leads('camera', 'Camera', `See what ${esc(named())} sees. This is still a trial.`, theirs('camera'), true) : '';
/* Each screen: its cards, in the order of the vacuum's own app */
const BODY = {
  alerts, screen: mapHere,
  carpet: carpetPage,
  floor: () => ['way', 'parts', 'arms', 'dirt', 'climb', 'rest'].map(k => group(k, '', options(k))).join(''),
  near: () => group('see', '', eyeRow('see') + eyeRow('photos')) + group('near', '', options('near')) + group('ai', 'AI Environment Recognition', options('ai')) + group('light', '', eyeRow('light')) + group('camera', '', camera()),
  pet: () => (screens().pet ? '<div class="paw" data-key="paw">' + ic('paw') + '</div>' : '') + group('careful', '', eyeRow('careful')) + group('petclean', 'Cleaning Settings', options('pet') + (screens().pet ? leads('petbeds', 'Pet Furniture', 'Put their bed and bowls on the map.', '#map/furn') : '')) + group('petsee', '', petCard() + eyeRow('petPhotos')),
  voice: () => group('voice', '', voiceCard()),
  matter: () => screens().matter ? group('matter', '', leads('matter', 'Matter', `Adds ${esc(named())} to a smart home app.`, theirs('settings'), true)) : '',
  more: () => group('dnd', '', SPAN.quiet.real() || bare.on ? leads('dnd', 'Do Not Disturb Mode', quietIs(), '#settings/dnd') : '') + group('power', '', span('cheap') + options('power')) + group('light', '', led() + lock()) + group('safe', '', options('safe')) + group('sound', 'Volume and language', soundRows()),
  dnd: () => group('quiet', '', span('quiet') + heldRows())
};
function html() {
  if (!S()) return live.duid ? askingLine() : ''; const own = part === 'alerts' || part === 'screen', off = !own && offline(), ask = !own && waiting(NEEDS), hush = ask && Date.now() - opened < 4000;
  /* The first time everything appears at once, not row by row, unless the vacuum takes long to answer. */
  const all = hush ? '' : BODY[part](); return `${bare.on && !own ? `<p class="sub">${LATER}</p>` : ''}${off ? away() : ask ? askingLine() : ''}${own ? all : `<fieldset data-key="all"${off || bare.on ? ' disabled' : ''}>${all || (hush || ask ? '' : `<p class="soft">${esc(name())} has nothing to set here.</p>`)}</fieldset>`}${part === 'more' ? '<p class="ds-credit">The way this page talks to your vacuum comes from LocalRock Web by Sidon Kodraliu (MIT license). Not affiliated with Roborock.</p>' : ''}`;
}
/* Other words to find a row by */
const ALSO = {
  mapway: 'slow jerky choppy smooth tv television graphics original fast rendering',
  'f-cleaning_pattern': 'lines route boards crossed', 'f-remove_mop': 'take the mops off to vacuum', 'f-under_furniture': 'clean under low furniture tower laser', 'f-right_brush_stretch': 'brush into corners', 'f-corner_mop_stretch': 'mop into corners', 'f-gap_deep_clean': 'narrow gaps', 'f-mop_again': 'mop dirty spots again',
  'f-climbing_arms_high_sill': 'climb high thresholds', 'f-uncleaned_area_reminder': 'tell me about missed spots', 'f-high_pile_carpet': 'rise on high-pile carpets', 'f-carpet_boost': 'suction', 'f-carpet_first': 'carpets first', carpet: 'carpet mode vacuum only avoid cross mop stay off', 'f-collision_mode': 'around furniture bump careful get close',
  'f-pet_supplies_deep_clean': 'bowls beds', see: 'recognize things camera cables', photos: 'photos of things in the way pictures', light: "light when it's dark lamp", careful: 'careful around pets', petPhotos: 'photos of pets pictures', pet: 'find my pet', dnd: 'quiet hours night', quiet: 'use quiet hours night', led: 'status light', lock: 'child lock buttons',
  cheap: 'charge at cheaper hours electricity', 'f-optimize_battery': 'look after the battery care', 'f-offline_map': 'find it with an empty battery', 'f-water_leak_check': 'stop when water leaks', assistant: 'hello rocky', voice: 'sound language', volume: 'sound loud', 'f-voice_control_led': 'listening light', matter: 'smart home apple google alexa'
};
/** Every row of every group, for the search on the page around this one */
export const index = () => { if (!S()) return []; need(NEEDS); return Object.entries(BODY).flatMap(([k, body]) => rowsOf(body(), GROUPS[k], `settings/${k}/`, ALSO)).filter(r => r.to !== 'settings/more/dnd').concat({ text: 'Manage Maps', small: 'Rename, copy, delete, more than one floor, a new map', group: 'Vacuum', to: 'settings/maps', also: 'saved maps' }); };
const flip = (key, real, act) => () => { const v = !shown(key, real()); save(key, v, act(v), real); }, R = k => () => S()?.robotSettings[k], N = k => () => live.app?.notify[k], notify = k => flip(k, N(k), v => () => post('api/notify', { [k]: v }));
export const acts = {
  volume(el, v) { v = +v === 5 ? 10 : +v; save('volume', v, say('setVolume', { volume: v }), R('volume')); },   // the quietest is 10%
  async hear(el) { if (await run(say('findMe'), {}, { el, wait: 'Calling…' })) toast(S().robotSettings.volume > 0 ? `${name()} calls out now, so you can also find it this way` : 'The volume is off, so you may not hear it'); },
  async voice(el, v) {
    const p = packs()?.find(x => String(x.id) === String(v)); if (!p || going() || p.id === S().voice.currentSid) return; trouble = null; mine = { sid: p.id, title: p.title, duid: live.duid };
    if (!await run(say('installVoicePack', { sid: p.id }))) mine = null; heardVoice(); repaint();
  },
  quiet() { const v = shown('quiet', SPAN.quiet.real()); setSpan('quiet', +(v[0] === '0') + v.slice(1)); }, cheap: pick(on => { const v = shown('cheap', SPAN.cheap.real()); setSpan('cheap', on + v.slice(1)); }),
  led: flip('led', R('ledEnabled'), v => say('setLed', { on: v })), lock: flip('lock', R('childLock'), v => say('setChildLock', { locked: v })),
  carpet: pick(v => {
    if (+v === 3) return; const cross = say('setFeature', { id: 'carpet_cross', value: +(v === 'cross') }), was = R('carpetMode')(), over = option('carpet_cross'), mode = say('setCarpetMode', { mode: +v });
    save('carpet', v === 'cross' ? v : +v, async () => { if (v !== 'cross' && +v !== was) await mode(); if (over !== null && !!over !== (v === 'cross')) await cross(); }, carpetIs);
  }),
  ...Object.fromEntries(Object.keys(HELD).map(k => ['quiet-' + k, flip('quiet-' + k, () => !!answerOf('quiet')?.got?.[k], v => via('quiet', { key: k, on: !!v }))])),
  assistant: flip('assistant', () => S()?.voice.enabled, v => say('setVoiceSwitch', { on: v })),
  async pet(el) { if (await ask('Look for your pet?', `${name()} leaves its dock and drives through your home with its camera on. It has to be on the dock and not cleaning.`, 'Start')) run(say('findPet'), {}, { el, wait: 'Starting…', done: `${name()} is looking for your pet` }); },
  enabled() { const v = !shown('enabled', N('enabled')()); notify('enabled')(); if (v && support() === 'ok' && !onHere()) acts.push(); },   // one tap for both
 mapway: pick(v => { way.want = v; repaint(); }), errors: notify('errors'), finished: notify('finished'), dock: notify('dock'),
  ...Object.fromEntries(Object.keys(EYES).map(k => [k, () => setEye(k, !eye(k))])),
  async push() {
    if (turning) return; turning = true; const off = onHere(), done = off ? turnOff() : turnOn(); repaint();   // asked before anything else happens: browsers want that right after the tap
    try { const ok = await done; toast(off ? 'Alerts are off on this device' : ok ? 'Alerts are on for this device' : 'This browser said no to alerts', !off && !ok); } catch (e) { toast(e.message, true); }
    turning = false; repaint();
  }
};
/* Some change how it stands on the floor, so not while it cleans. */
const RESTS = ['under_furniture', 'high_pile_carpet'];
for (const d of FEATURE_DEFS) acts[act(d.id)] = d.choices ? pick(v => setOption(d.id, +v)) : () => {
  const on = +!shown(d.id, option(d.id)); if (RESTS.includes(d.id) && now().job) return toast(`${name()} can't change that while it cleans`, true);
  if (d.id === 'high_pile_carpet' && on && option('carpet_first') === 0) return toast('Turn on Vacuum Carpet First before this', true); setOption(d.id, on);
};

let floors = null;                                                      // ends the list of saved maps
TAB.settings = {
  draw(main) { opened = Date.now(); if (part === 'maps') { floors = floorsIn(main); return; } need(NEEDS); askPhotos(); need(['voicePacks'], 6e5); setTimeout(repaint, 4050); paint(main, html()); placeRug(main, lookNow()); },
  live(what) { heardVoice(); if (what === 'own' || part === 'maps') return; need(NEEDS.filter(a => !told(a)), 15e3); need(['voicePacks'], told('voicePacks') ? 6e5 : 6e4); paint($('#main'), html()); placeRug($('#main'), lookNow()); },
  leave() { flush(); floors?.(); floors = null; }, acts
};
onPhotos(repaint);
on('app', () => { if (tab === 'settings') repaint(); });
on('vac', renew);
