/**
 * The words that send someone to Plan's area scan.
 *
 * The scan's button lives in `views/plan-area-scan.ts`; a placement refusal
 * (`prd-tree/change-placement.ts`), a move that found no home and the tour all
 * point at it by name. One label here, so a renamed button cannot leave a hint
 * naming one that is gone.
 */

/** The split button's main action, as its label reads. */
export const AREA_SCAN_LABEL = "Scan code for areas";

/** The split button's menu action. */
export const NEW_AREA_LABEL = "New area";

/** Where the button is, for a hint shown on another page. */
export const AREA_SCAN_POINTER = `Nowhere fits? Run ${AREA_SCAN_LABEL} in Plan › Product areas, or add one there with ${NEW_AREA_LABEL}.`;
