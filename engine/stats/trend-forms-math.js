// Pure helpers behind stats/trend-forms.js, kept apart so tests can load them.

// Five steps of one hue (the project's own), zero in the muted track.
export const STEPS = ["40", "66", "99", "cc", "ff"];

export function activityLevel(value, max) {
  if (!(value > 0) || !(max > 0)) return -1;
  // Square root: spreads the steps more than a log would, yet a light day
  // beside a heavy one still shows.
  const t = Math.sqrt(value / max);
  return Math.min(STEPS.length - 1, Math.floor(t * STEPS.length));
}
