/*
 * Roborock status codes and the values the app sends, ported from LocalRock's VacuumStatus.kt,
 * SmartPlan.kt and RoomCleanModes.kt. Shared by the server and the browser.
 */

/** The fields of get_status this app reads. Anything the robot did not report is undefined. */
export interface VacuumStatus {
  battery?: number;
  state?: number;
  fanPower?: number;
  /** `seq_type` on the wire: 1 while vacuum-then-mop is set. */
  cleanSequenceType?: number;
  cleanArea?: number;
  cleanTime?: number;
  errorCode?: number;
  waterBoxStatus?: number;
  /** `water_box_mode` on the wire. */
  waterBoxCustomMode?: number;
  chargeStatus?: number;
  dockErrorStatus?: number;
  /** Which dock the robot sits on (DockCapabilities); 0 or missing without a dock. */
  dockType?: number;
  /** `dss` on the wire: dock state bits; the low two report the plumbing module. */
  dockStatus?: number;
  dryStatus?: number;
  /** `rdt` on the wire: seconds of mop drying left. */
  remainingDryTimeSec?: number;
  /** Loaded map in the upper bits (see loadedMapFlag). */
  mapStatus?: number;
  /** Bit LAB_STATUS_MAP_SAVING while the robot keeps maps, LAB_STATUS_MULTI_LEVEL while multi-level maps are on. */
  labStatus?: number;
  /** 0 = recognise the floor automatically, 1 = pick the map by hand. */
  switchMapMode?: number;
  /** 0 once a clean job is over; non-zero through the breaks inside one. */
  inCleaning?: number;
  /** How far through the current job the robot says it is, 0..100. */
  cleanPercent?: number;
}

/** Wire name of each VacuumStatus field. */
export const STATUS_FIELDS: Record<keyof VacuumStatus, string> = {
  battery: 'battery',
  state: 'state',
  fanPower: 'fan_power',
  cleanSequenceType: 'seq_type',
  cleanArea: 'clean_area',
  cleanTime: 'clean_time',
  errorCode: 'error_code',
  waterBoxStatus: 'water_box_status',
  waterBoxCustomMode: 'water_box_mode',
  chargeStatus: 'charge_status',
  dockErrorStatus: 'dock_error_status',
  dockType: 'dock_type',
  dockStatus: 'dss',
  dryStatus: 'dry_status',
  remainingDryTimeSec: 'rdt',
  mapStatus: 'map_status',
  labStatus: 'lab_status',
  switchMapMode: 'switch_map_mode',
  inCleaning: 'in_cleaning',
  cleanPercent: 'clean_percent',
};

export const LAB_STATUS_MAP_SAVING = 1;
export const LAB_STATUS_MULTI_LEVEL = 2;
export const SWITCH_MAP_MODE_SMART = 0;
export const SWITCH_MAP_MODE_MANUAL = 1;

/** loadedMapFlag when no saved map is loaded: after a mapping run, or with no map at all (map_status 252-255). */
export const UNSAVED_MAP_FLAG = 63;
/** map_status bit set while the robot holds any map. */
export const MAP_STATUS_PRESENT = 1;

export function multiLevelEnabled(s: VacuumStatus): boolean | undefined {
  return s.labStatus === undefined ? undefined : (s.labStatus & LAB_STATUS_MULTI_LEVEL) !== 0;
}

/** False on a robot that will not store a map: it refuses manual_segment_map (issue #17). */
export function mapSavingEnabled(s: VacuumStatus): boolean | undefined {
  return s.labStatus === undefined ? undefined : (s.labStatus & LAB_STATUS_MAP_SAVING) !== 0;
}

/** mapFlag of the loaded map: map_status >> 2, or UNSAVED_MAP_FLAG while a new map is unsaved. */
export function loadedMapFlag(s: VacuumStatus): number | undefined {
  return s.mapStatus === undefined ? undefined : s.mapStatus >> 2;
}

/** True while the robot holds a newly built map that has not been saved. */
export function unsavedMapPresent(s: VacuumStatus): boolean {
  return loadedMapFlag(s) === UNSAVED_MAP_FLAG && s.mapStatus !== undefined && (s.mapStatus & MAP_STATUS_PRESENT) !== 0;
}

/** True when the robot sits on its dock and is not in the middle of a clean. */
export function isDockedAndIdle(s: VacuumStatus): boolean {
  return s.inCleaning === 0 && (s.state === State.CHARGING || s.state === State.CHARGING_COMPLETE);
}

/**
 * The room types the official app offers when you edit a room. The robot keeps the type as a numeric
 * tag per room and uses it to adjust cleaning preferences and order in the smart modes. Living room,
 * Dining room, Kitchen and Hall were read back from the robot after the official app set them; the
 * rest come from the official app's own tag table.
 */
export const ROOM_TYPES: ReadonlyArray<{ label: string; tag: number }> = [
  { label: 'Living room', tag: 6 },
  { label: 'Kitchen', tag: 14 },
  { label: 'Dining room', tag: 13 },
  { label: 'Bedroom', tag: 1 },
  { label: 'Master bedroom', tag: 2 },
  { label: 'Guest bedroom', tag: 3 },
  { label: 'Bathroom', tag: 15 },
  { label: 'Study', tag: 9 },
  { label: 'Corridor', tag: 8 },
  { label: 'Hall', tag: 10 },
  { label: 'Balcony', tag: 7 },
];

export const DockErrorCodes = {
  OK: 0,
  DUCT_BLOCKAGE: 34,
  WATER_EMPTY: 38,
  DIRTY_TANK_FULL: 39,
  DIRTY_TANK_LATCH_OPEN: 44,
  NO_DUSTBIN: 46,
  CLEANING_TANK_FULL_OR_BLOCKED: 53,
} as const;

export function describeDockError(code: number): string {
  switch (code) {
    case DockErrorCodes.OK: return '';
    case DockErrorCodes.DUCT_BLOCKAGE: return "The dock's dust duct is blocked";
    case DockErrorCodes.WATER_EMPTY: return 'No clean water left in the tank';
    case DockErrorCodes.DIRTY_TANK_FULL: return 'The dirty water tank is full';
    case DockErrorCodes.DIRTY_TANK_LATCH_OPEN: return "The dirty water tank isn't locked in";
    case DockErrorCodes.NO_DUSTBIN: return 'The dust bag is missing';
    case DockErrorCodes.CLEANING_TANK_FULL_OR_BLOCKED: return 'The washing tray is full or blocked';
    default: return `Dock error ${code}`;
  }
}

export const State = {
  STARTING: 1,
  CHARGER_DISCONNECTED: 2,
  IDLE: 3,
  REMOTE_CONTROL_ACTIVE: 4,
  CLEANING: 5,
  RETURNING_HOME: 6,
  MANUAL_MODE: 7,
  CHARGING: 8,
  CHARGING_ERROR: 9,
  PAUSED: 10,
  SPOT_CLEANING: 11,
  ERROR: 12,
  SHUTTING_DOWN: 13,
  UPDATING: 14,
  DOCKING: 15,
  GOING_TO_TARGET: 16,
  ZONED_CLEANING: 17,
  SEGMENT_CLEANING: 18,
  EMPTYING_BIN: 22,
  WASHING_MOP: 23,
  NOT_CHARGING: 24,
  /** A second code for washing the mop; the official app names both the same. */
  WASHING_MOP_ALT: 25,
  GOING_TO_WASH_MOP: 26,
  DRYING_MOP: 27,
  /** The official app and python-roborock both name 28 "in call" (a live video call is open). */
  IN_CALL: 28,
  /** The robot reports 29 for the whole app_start_build_map run. */
  MAPPING: 29,
  EGG_ATTACK: 30,
  /** Reported while the robot patrols with its camera: the pet search and Cruise. */
  PATROLLING: 32,
  SETUP_MOP: 33,
  TEARDOWN_MOP: 34,
  CHARGING_COMPLETE: 100,
  OFFLINE: 101,
  LOCKED: 103,
} as const;

/** The official app's display table, cross-checked with python-roborock. */
export function describeState(state: number): string {
  switch (state) {
    case 0: return 'Getting info';
    case State.STARTING: return 'Starting';
    case State.CHARGER_DISCONNECTED: return 'Sleeping';
    case State.IDLE: return 'Idle';
    case State.REMOTE_CONTROL_ACTIVE: return 'Remote control';
    case State.CLEANING: return 'Cleaning';
    case State.RETURNING_HOME: return 'Returning home';
    case State.MANUAL_MODE: return 'Driven by hand';
    case State.CHARGING: return 'Charging';
    case State.CHARGING_ERROR: return 'Charging error';
    case State.PAUSED: return 'Paused';
    case State.PATROLLING: return 'Driving around to look';
    case State.SPOT_CLEANING: return 'Spot cleaning';
    case State.ERROR: return 'Error';
    case State.SHUTTING_DOWN: return 'Shutting down';
    case State.UPDATING: return 'Updating';
    case State.DOCKING: return 'Docking';
    case State.GOING_TO_TARGET: return 'Going to target';
    case State.ZONED_CLEANING: return 'Zoned cleaning';
    case State.SEGMENT_CLEANING: return 'Room cleaning';
    case State.MAPPING: return 'Mapping';
    case State.NOT_CHARGING: return 'Idle';
    case State.WASHING_MOP: case State.WASHING_MOP_ALT: return 'Washing mop';
    case State.GOING_TO_WASH_MOP: return 'Going to wash mop';
    case State.DRYING_MOP: return 'Drying mop';
    case State.IN_CALL: return 'In call';
    case State.EGG_ATTACK: return 'Scanning';
    case State.SETUP_MOP: return 'Putting its mops on';
    case State.TEARDOWN_MOP: return 'Taking its mops off';
    case 36: return 'Demo mode';
    case 37: return 'Dancing';
    case 38: return 'Sorting';
    case 39: return 'Driven by hand to pick something up';
    case 40: return 'Stopped in an emergency';
    case 41: return 'Resetting';
    case 42: return 'Programming mode';
    case 43: return 'Swapping its mops';
    case State.EMPTYING_BIN: return 'Emptying the bin';
    case State.CHARGING_COMPLETE: return 'Fully charged';
    case State.OFFLINE: return 'Offline';
    case State.LOCKED: return 'Saving map';
    default: return `State ${state}`;
  }
}

/** What each number means, in VacMITM's own words; the same numbering covers robot and dock errors. */
const ERROR_TEXT: Record<number, string> = {
  1: "The laser sensor on top has a fault",
  2: "The front bumper is stuck",
  3: "A wheel is off the ground",
  4: "A drop sensor underneath has a fault",
  5: "The main brush is jammed",
  6: "The side brush is jammed",
  7: "It's stuck, or its big wheels can't turn",
  8: "It's stuck and can't get out",
  9: "The dustbin is missing",
  10: "The filter is damp or clogged",
  11: "Something magnetic is confusing it",
  12: "The battery is almost empty",
  13: "It can't charge",
  14: "It's too hot or too cold to run",
  15: "There's dust on the wall sensor",
  16: "It isn't standing level",
  17: "The side brush has a fault",
  18: "The suction fan has a fault",
  19: "The dock has no power",
  20: "There's dust on the sensor that watches the floor",
  21: "The bumper on top is pressed in",
  22: "It can't pick up the dock's signal",
  23: "It can't get back to its dock",
  24: "It's standing in a no-go zone or on a no-go line",
  25: "The camera has a fault",
  26: "The wall sensor has a fault",
  27: "Something is jamming the mop",
  28: "It seems to be standing on a carpet",
  29: "It can't get over the carpet",
  31: "The sensors at the front and back have a fault",
  32: "The dustbin or its filter is missing",
  34: "The dust compartment of the dock needs cleaning",
  35: "The dock gets the wrong voltage",
  36: "There's dust on the front sensor",
  37: "There's dust on the back sensor",
  38: "The clean water tank needs a look",
  39: "The dirty water tank needs a look",
  40: "The dock's water filter is missing",
  41: "The dock's motorized door won't open",
  42: "The water filter may not sit right",
  43: "The dock's position switch has a fault",
  44: "The lid of the dirty water tank may be open",
  45: "The dock's motorized door won't close",
  46: "The dust bag may not sit right",
  48: "Filling up with water didn't work",
  49: "Pumping out the dirty water didn't work",
  51: "A part got too hot or too cold",
  52: "The washing tray needs a look",
  53: "The washing tray is full",
  54: "A mop holder came off",
  55: "The washing tray needs a look",
  56: "Something is jamming the mop",
  57: "The brush that cleans the washing tray has a fault",
  59: "The big wheels can't turn",
  60: "The small front wheel can't turn",
  61: "Something may keep the laser tower from moving up and down",
  62: "The water filter of the washing tray needs a look",
  76: "The roller mop is missing",
  77: "The duct for dirty water is missing",
  78: "The vacuum's own dirty water tank is missing",
  79: "The roller mop came off",
  80: "The duct for dirty water came off",
  81: "The vacuum's own dirty water tank came off",
  82: "The cover over the roller mop has a fault",
  83: "The part that opens the drain has a fault",
  84: "The vacuum's own dirty water tank doesn't drain",
  85: "A mop holder is missing",
  86: "Something is jamming the climbing arm",
  95: "A mop holder didn't go on",
  97: "The cleaning solution may be running out",
  98: "There's dust on the laser sensor",
  99: "The washing tray needs a look",
  141: "It's stuck, or its big wheels can't turn",
  143: "It's stuck, or its big wheels can't turn",
  154: "The side brush has a fault",
  155: "The suction fan has a fault",
  644: "The dustbin is full",
  100: "Internal error. Turn it off and on again.",
  101: "Internal error. Turn it off and on again.",
  102: "Internal error. Turn it off and on again.",
  103: "Internal error. Turn it off and on again.",
  104: "Internal error. Turn it off and on again.",
  105: "Internal error. Turn it off and on again.",
  106: "Internal error. Turn it off and on again.",
  107: "Internal error. Turn it off and on again.",
  108: "Internal error. Turn it off and on again.",
  109: "Internal error. Turn it off and on again.",
  110: "Internal error. Turn it off and on again.",
  111: "Internal error. Turn it off and on again.",
  112: "Internal error. Turn it off and on again.",
  113: "Internal error. Turn it off and on again.",
  114: "Internal error. Turn it off and on again.",
  115: "Internal error. Turn it off and on again.",
  116: "Internal error. Turn it off and on again.",
  117: "Internal error. Turn it off and on again.",
  118: "Internal error. Turn it off and on again.",
  119: "Internal error. Turn it off and on again.",
  120: "Internal error. Turn it off and on again.",
  121: "Internal error. Turn it off and on again.",
  122: "Internal error. Turn it off and on again.",
  123: "Internal error. Turn it off and on again.",
  124: "Internal error. Turn it off and on again.",
  125: "Internal error. Turn it off and on again.",
  128: "Internal error. Turn it off and on again.",
  129: "Internal error. Turn it off and on again.",
  164: "Internal error. Turn it off and on again.",
  165: "Internal error. Turn it off and on again.",
  166: "Internal error. Turn it off and on again.",
  167: "Internal error. Turn it off and on again.",
  169: "Internal error. Turn it off and on again.",
  171: "Internal error. Turn it off and on again.",
  172: "Internal error. Turn it off and on again.",
  253: "Internal error. Turn it off and on again.",
  254: "Internal error. Turn it off and on again.",
  255: "Internal error. Turn it off and on again.",
  126: "Dock error. Take its plug out for 10 seconds, then put it back in.",
  127: "Dock error. Take its plug out for 10 seconds, then put it back in.",
  130: "Dock error. Take its plug out for 10 seconds, then put it back in.",
  131: "Dock error. Take its plug out for 10 seconds, then put it back in.",
  134: "Dock error. Take its plug out for 10 seconds, then put it back in.",
  145: "Dock error. Take its plug out for 10 seconds, then put it back in.",
  147: "Dock error. Take its plug out for 10 seconds, then put it back in.",
  148: "Dock error. Take its plug out for 10 seconds, then put it back in.",
  149: "Dock error. Take its plug out for 10 seconds, then put it back in.",
  150: "Dock error. Take its plug out for 10 seconds, then put it back in.",
  151: "Dock error. Take its plug out for 10 seconds, then put it back in.",
  152: "Dock error. Take its plug out for 10 seconds, then put it back in.",
  153: "Dock error. Take its plug out for 10 seconds, then put it back in.",
  156: "Dock error. Take its plug out for 10 seconds, then put it back in.",
  157: "Dock error. Take its plug out for 10 seconds, then put it back in.",
  158: "Dock error. Take its plug out for 10 seconds, then put it back in.",
  159: "Dock error. Take its plug out for 10 seconds, then put it back in.",
  160: "Dock error. Take its plug out for 10 seconds, then put it back in.",
  163: "Dock error. Take its plug out for 10 seconds, then put it back in.",
};

export function describeError(code: number): string {
  if (code === 0) return '';
  return ERROR_TEXT[code] ?? `Error code ${code}`;
}

export const FanPower = {
  QUIET: 101,
  BALANCED: 102,
  TURBO: 103,
  MAX: 104,
  /** No suction: what the official app sets for its Mop tab. */
  OFF: 105,
  CUSTOM: 106,
  SMART: 110,
} as const;

export const WaterBoxMode = {
  OFF: 200,
  LOW: 201,
  MEDIUM: 202,
  HIGH: 203,
  CUSTOM: 204,
  SMART: 209,
  SLIDE_MEDIUM: 235,
} as const;

/** Pure-water-flow robots report 201/202/203 back as 225/235/245. */
export function normalizeWaterMode(code: number | undefined): number | undefined {
  switch (code) {
    case 225: return WaterBoxMode.LOW;
    case WaterBoxMode.SLIDE_MEDIUM: return WaterBoxMode.MEDIUM;
    case 245: return WaterBoxMode.HIGH;
    default: return code;
  }
}

export const MopRoute = {
  STANDARD: 300,
  DEEP: 301,
  CUSTOM: 302,
  DEEP_PLUS: 303,
  FAST: 304,
  SMART: 306,
} as const;

/** States in which the robot is out doing something and map or settings edits are refused. */
export const ACTIVE_STATES: ReadonlySet<number> = new Set([
  State.STARTING,
  State.CLEANING,
  State.RETURNING_HOME,
  State.MANUAL_MODE,
  State.PAUSED,
  State.SPOT_CLEANING,
  State.DOCKING,
  State.GOING_TO_TARGET,
  State.ZONED_CLEANING,
  State.SEGMENT_CLEANING,
  State.MAPPING,
]);

export const CLEANING_STATES: ReadonlySet<number> = new Set([
  State.CLEANING,
  State.SPOT_CLEANING,
  State.ZONED_CLEANING,
  State.SEGMENT_CLEANING,
]);

/** Reads bit `bit` of the hex newFeatureSet string, counting from its last character. */
export function newFeatureBit(newFeatureSet: string | null | undefined, bit: number): boolean {
  if (!newFeatureSet) return false;
  const fromEnd = 1 + Math.floor(bit / 4);
  if (fromEnd > newFeatureSet.length) return false;
  const nibble = parseInt(newFeatureSet[newFeatureSet.length - fromEnd]!, 16);
  if (Number.isNaN(nibble)) return false;
  return ((nibble >> (bit % 4)) & 1) === 1;
}

/** python-roborock NewFeatureStrBit.SMART_CLEAN_MODE_SET */
export const isSmartPlanSupported = (nfs: string | null | undefined) => newFeatureBit(nfs, 55);
/** python-roborock NewFeatureStrBit.WATER_SLIDE_MODE */
export const isWaterSlideSupported = (nfs: string | null | undefined) => newFeatureBit(nfs, 106);

/** Vacuum-then-mop (python-roborock CLEAN_THEN_MOP_MODE), set with app_set_clean_sequence_type. */
export const isVacuumThenMopSupported = (nfs: string | null | undefined) => newFeatureBit(nfs, 93);
/** The stock app names bit 102 CtmWithRepeat and sends repeat only for sequence type 1. */
export const isVacuumThenMopRepeatSupported = (nfs: string | null | undefined) => newFeatureBit(nfs, 102);
/** Stock CleanEfficiency allows deep routes outside mop-only mode. */
export const isCleanEfficiencySupported = (nfs: string | null | undefined) => newFeatureBit(nfs, 108);

/** SmartPlan is on if any of the three values is its smart code. */
export function isSmartModeSet(fan?: number, water?: number, mop?: number | null): boolean {
  return fan === FanPower.SMART || water === WaterBoxMode.SMART || mop === MopRoute.SMART;
}

/** Per-room settings are on if any of the three values is its custom code. */
export function isCustomizeModeSet(fan?: number, water?: number, mop?: number | null): boolean {
  return fan === FanPower.CUSTOM || water === WaterBoxMode.CUSTOM || mop === MopRoute.CUSTOM;
}

/** One room's settings, with codes from FanPower, WaterBoxMode and MopRoute. */
export interface RoomCleanMode {
  segment: number;
  fanPower: number;
  waterBoxMode: number;
  mopMode: number;
}

/** What a room without stored settings starts from. */
export function defaultRoomCleanMode(segment: number): RoomCleanMode {
  return { segment, fanPower: FanPower.BALANCED, waterBoxMode: WaterBoxMode.LOW, mopMode: MopRoute.STANDARD };
}

/** One entry per room in `segments`, the stored one where the robot has it. */
export function roomCleanModesFor(segments: number[], stored: RoomCleanMode[]): RoomCleanMode[] {
  const bySegment = new Map(stored.map((m) => [m.segment, m]));
  return segments.map((s) => bySegment.get(s) ?? defaultRoomCleanMode(s));
}

/** Lifetimes in seconds of use; the wash dock's two "_times" parts count runs since the last reset instead. */
export const CONSUMABLE_LIFETIME_S = {
  mainBrush: 300 * 3600,
  sideBrush: 200 * 3600,
  filter: 150 * 3600,
  sensor: 30 * 3600,
} as const;
export const CONSUMABLE_LIFETIME_RUNS = {
  cleaningBrush: 300,
  strainer: 150,
} as const;

/** Share of the life left, rounded up and clamped to 0..100, as the official app shows it. */
export function percentLeft(used: number, total: number): number {
  return Math.min(100, Math.max(0, Math.ceil(100 * (1 - used / total))));
}

/**
 * Only plain ASCII names for map names: the captured `length` can't tell a character count from a
 * byte count, and the two differ for names like "Kælder".
 */
export function mapNameBlocker(name: string): string | null {
  if (name.trim().length === 0) return 'Give the map a name';
  for (let i = 0; i < name.length; i++) {
    const code = name.charCodeAt(i);
    if (code < 0x20 || code > 0x7e) {
      return 'Map names can only use plain letters, digits and punctuation for now (no æ, ø, å or emoji)';
    }
  }
  return null;
}

/** Longest room name allowed (the server's real limit is unknown; 23 keeps map labels short). */
export const MAX_ROOM_NAME_LENGTH = 23;

/** Problem with a room name, or null. A leading { or [ makes the server read the form body as JSON. */
export function roomNameProblem(name: string): string | null {
  const clean = name.trim();
  if (clean.length === 0) return 'Enter a room name';
  if (clean.length > MAX_ROOM_NAME_LENGTH) return `Room names can be at most ${MAX_ROOM_NAME_LENGTH} characters`;
  if (clean.startsWith('{') || clean.startsWith('[')) return "Room names can't start with { or [";
  return null;
}
