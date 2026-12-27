/** Private storage bucket for photos of Silom's end-of-day report. */
export const SHOP_SALES_BUCKET = "shop-sales-reports";

/** Most photos kept with one Holy Bistro sales day. */
export const BISTRO_SALES_MAX_PHOTOS = 4;

/** How far back staff may log or correct a day (catching up a missed night). */
export const SHOP_SALES_MAX_DAYS_BACK = 7;

/**
 * Cash differences up to this many baht (counted vs. Silom, or staff vs.
 * Silom) count as a match: coins and rounding, not worth a manager's time.
 */
export const SHOP_SALES_TOLERANCE = 20;

/**
 * Before this hour (Bangkok) the form defaults to yesterday: the closing
 * shift logs the day after midnight.
 */
export const SHOP_SALES_DAY_ROLLOVER_HOUR = 6;
