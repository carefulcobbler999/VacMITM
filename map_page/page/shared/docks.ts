/** The docks that can clean the tray the mop is washed in by themselves, by dock_type. The page (dock.js) and our part of the server both use this. */
const TRAYS = new Set([13, 14, 16, 17, 20, 23, 26, 27, 29, 31, 33, 34, 37, 38, 41, 44, 46, 48]);
export const cleansTray = (dockType: number | null | undefined): boolean => TRAYS.has(dockType ?? -1);

/** VacuumStatus.backType while it drives to its dock in the middle of a clean to empty its dust. With any other number it washes its mops there. */
export const TO_EMPTY = 4;
