// Grill Field Companion · Local Storage (settings) and Session Storage (draft and tab-only values).

// ---------- Local Storage: settings as ONE JSON object ----------
export const SETTINGS_KEY = 'grillSettings';

export const DEFAULT_SETTINGS = Object.freeze({
  examiner: '',            // shown in the header and stamped on each entry
  centre: '',              // viva centre / block, stamped on each entry
  window: 7,               // W for the rolling statistics (P1: 3 + 109 mod 5 = 7). Goes to the worker
  drift: 10,               // drift alert threshold in score points. Goes to the worker and the chart
  passMark: 40,            // drawn as a line on the chart; marks below it are highlighted
  defaultOutcome: 'Pass',  // preselected outcome in a fresh form
  palette: 'ember',        // chart colours: 'ember' or 'contrast'
});

export function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    // Merge with the defaults so a setting added later still has a value.
    return validateSettings({ ...DEFAULT_SETTINGS, ...JSON.parse(raw) }).settings;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

// Returns { settings, errors }: errors is a list of messages for the form.
export function validateSettings(s) {
  const errors = [];
  const out = { ...s };
  out.examiner = String(s.examiner ?? '').trim().slice(0, 60);
  out.centre = String(s.centre ?? '').trim().slice(0, 60);
  out.window = Number(s.window);
  if (!Number.isInteger(out.window) || out.window < 3 || out.window > 30) { errors.push('Window W must be a whole number from 3 to 30.'); out.window = DEFAULT_SETTINGS.window; }
  out.drift = Number(s.drift);
  if (!Number.isFinite(out.drift) || out.drift < 1 || out.drift > 50) { errors.push('Drift alert must be between 1 and 50 points.'); out.drift = DEFAULT_SETTINGS.drift; }
  out.passMark = Number(s.passMark);
  if (!Number.isInteger(out.passMark) || out.passMark < 0 || out.passMark > 100) { errors.push('Pass mark must be a whole number from 0 to 100.'); out.passMark = DEFAULT_SETTINGS.passMark; }
  if (!['Pass', 'Borderline', 'Re-viva', 'Copy suspected'].includes(out.defaultOutcome)) out.defaultOutcome = DEFAULT_SETTINGS.defaultOutcome;
  if (!['ember', 'contrast'].includes(out.palette)) out.palette = DEFAULT_SETTINGS.palette;
  return { settings: out, errors };
}

export function saveSettings(s) {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(s)); // Local Storage only holds strings
}

export function resetSettings() {
  localStorage.removeItem(SETTINGS_KEY);
  return { ...DEFAULT_SETTINGS };
}

// ---------- Session Storage: this tab only ----------
export const DRAFT_KEY = 'grillDraft';
export const TAB_ADDED_KEY = 'grillTabAdded';   // entries saved in this tab
export const FILTER_KEY = 'grillFilter';        // the entries list filter of this tab

// P6 (R = 109): K = 2 + (109 mod 4) = 2 + 1 = 3 seconds.
export const AUTOSAVE_MS = 3000;

function sget(key) {
  try { return sessionStorage.getItem(key); } catch { return null; }
}
function sset(key, value) {
  try { sessionStorage.setItem(key, value); return true; } catch { return false; }
}

export function loadDraft() {
  try { return JSON.parse(sget(DRAFT_KEY) || 'null'); } catch { return null; }
}
export function saveDraft(draft) { return sset(DRAFT_KEY, JSON.stringify(draft)); }
export function clearDraft() { try { sessionStorage.removeItem(DRAFT_KEY); } catch { /* ignore */ } }

export function tabAdded() { return Number(sget(TAB_ADDED_KEY) || 0); }
export function bumpTabAdded() { const n = tabAdded() + 1; sset(TAB_ADDED_KEY, String(n)); return n; }

export function loadFilter() {
  try { return JSON.parse(sget(FILTER_KEY) || 'null') || { from: '', to: '', outcome: '' }; } catch { return { from: '', to: '', outcome: '' }; }
}
export function saveFilter(f) { sset(FILTER_KEY, JSON.stringify(f)); }
