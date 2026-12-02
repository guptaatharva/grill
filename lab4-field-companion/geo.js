// Grill Field Companion · Geolocation wrapped in Promises.

// Options chosen for a viva-day examiner (explained in the README):
// - enableHighAccuracy: true. Lab rooms are 20-50 m apart in one building; a coarse Wi-Fi fix cannot tell them apart.
// - timeout: 10000. A viva slot is about 5 minutes; waiting longer than 10 s for a fix holds up the next student.
// - maximumAge: 60000. The examiner sits in one room for several vivas, so a fix up to 1 minute old is still the same room.
export const GEO_OPTIONS = { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 };

export const GEO_MESSAGES = {
  1: 'Code 1: location is blocked for this site. Allow it from the lock icon in the address bar, or type the room coordinates below. You can also save now as "location pending".',
  2: 'Code 2: the device could not work out a position (common on a lab PC or when offline). Type the coordinates below, or save as "location pending" and attach a location later.',
  3: 'Code 3: no position within 10 seconds. Try again near a window, type the coordinates below, or save as "location pending".',
};

export class GeoError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

export function supported() {
  return 'geolocation' in navigator;
}

export function getPosition(options = GEO_OPTIONS) {
  return new Promise((resolve, reject) => {
    if (!supported()) { reject(new GeoError(0, 'This browser has no Geolocation. Type the coordinates below.')); return; }
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, acc: Math.round(p.coords.accuracy), at: p.timestamp }),
      (err) => reject(new GeoError(err.code, GEO_MESSAGES[err.code] || err.message)),
      options,
    );
  });
}

// Live tracking while the examiner walks between rooms. Returns a stop() function that calls clearWatch.
export function watch(onFix, onError, options = GEO_OPTIONS) {
  if (!supported()) { onError(new GeoError(0, 'This browser has no Geolocation.')); return () => {}; }
  const id = navigator.geolocation.watchPosition(
    (p) => onFix({ lat: p.coords.latitude, lng: p.coords.longitude, acc: Math.round(p.coords.accuracy), at: p.timestamp }),
    (err) => onError(new GeoError(err.code, GEO_MESSAGES[err.code] || err.message)),
    options,
  );
  return () => navigator.geolocation.clearWatch(id);
}
