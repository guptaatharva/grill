/*
 * Geolocation: find the nearest viva centre and work out when to leave.
 *
 * Centre coordinates are approximate campus locations, used as sample data.
 */
(function (G) {
  'use strict';

  G.CENTRES = [
    { id: 'central',   name: 'Central Campus, Hosur Road',     room: 'Block II · Lab 204',      lat: 12.9343, lon: 77.6060 },
    { id: 'bgroad',    name: 'Bannerghatta Road Campus',       room: 'Block A · Lab 3',         lat: 12.8752, lon: 77.5960 },
    { id: 'kengeri',   name: 'Kengeri Campus',                 room: 'Engineering Block · L12', lat: 12.8625, lon: 77.4380 },
    { id: 'ypr',       name: 'Yeshwanthpur Campus',            room: 'Main Block · Lab 5',      lat: 13.0378, lon: 77.5353 },
    { id: 'pune',      name: 'Pune Lavasa Campus',             room: 'Academic Block · Lab 1',  lat: 18.4089, lon: 73.5079 },
    { id: 'ncr',       name: 'Delhi NCR Campus',               room: 'Block C · Lab 2',         lat: 28.7041, lon: 77.4320 }
  ];

  var CHECK_IN_BUFFER_MIN = 15;   // Grill opens the viva room 15 min before the slot
  var CITY_SPEED_KMH = 20;        // rough average for city traffic
  var ROAD_FACTOR = 1.3;          // roads are longer than a straight line

  function toRad(d) { return d * Math.PI / 180; }

  // Great-circle distance in km.
  function haversine(lat1, lon1, lat2, lon2) {
    var R = 6371;
    var dLat = toRad(lat2 - lat1), dLon = toRad(lon2 - lon1);
    var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * R * Math.asin(Math.sqrt(a));
  }

  function rankCentres(lat, lon) {
    return G.CENTRES.map(function (c) {
      return Object.assign({}, c, { km: haversine(lat, lon, c.lat, c.lon) });
    }).sort(function (a, b) { return a.km - b.km; });
  }

  function travelMinutes(km) {
    return Math.max(5, Math.round(km * ROAD_FACTOR / CITY_SPEED_KMH * 60));
  }

  // slot: 'YYYY-MM-DDTHH:MM' (local time). Returns a Date or null.
  function leaveBy(slot, km) {
    if (!slot) return null;
    var t = new Date(slot);
    if (isNaN(t)) return null;
    return new Date(t.getTime() - (travelMinutes(km) + CHECK_IN_BUFFER_MIN) * 60000);
  }

  var MESSAGES = {
    unsupported: 'This browser has no Geolocation API. Pick your centre from the list instead.',
    insecure: 'Location only works on https:// or http://localhost. Open the page through the local server, or pick your centre from the list.',
    1: 'Location permission was denied. Grill will not ask again on its own. Pick your centre from the list, or allow location in the site settings (the icon left of the address bar) and press the button again.',
    2: 'Your position could not be found (no GPS or network location). Check that location services are on, or pick your centre from the list.',
    3: 'Finding your position took too long. Try again near a window or on Wi-Fi, or pick your centre from the list.'
  };

  function locate() {
    return new Promise(function (resolve, reject) {
      if (!window.isSecureContext) { reject({ code: 'insecure', message: MESSAGES.insecure }); return; }
      if (!('geolocation' in navigator)) { reject({ code: 'unsupported', message: MESSAGES.unsupported }); return; }
      navigator.geolocation.getCurrentPosition(function (pos) {
        resolve({ lat: pos.coords.latitude, lon: pos.coords.longitude, accuracy: Math.round(pos.coords.accuracy), at: Date.now() });
      }, function (err) {
        reject({ code: err.code, message: MESSAGES[err.code] || err.message });
      }, { enableHighAccuracy: false, timeout: 15000, maximumAge: 5 * 60000 });
    });
  }

  // Reports 'granted' | 'denied' | 'prompt' | 'unknown', and calls onChange when the user flips it.
  function permissionState(onChange) {
    if (!navigator.permissions || !navigator.permissions.query) return Promise.resolve('unknown');
    return navigator.permissions.query({ name: 'geolocation' }).then(function (status) {
      if (onChange) status.onchange = function () { onChange(status.state); };
      return status.state;
    }, function () { return 'unknown'; });
  }

  G.geo = {
    locate: locate,
    rankCentres: rankCentres,
    travelMinutes: travelMinutes,
    leaveBy: leaveBy,
    permissionState: permissionState,
    bufferMinutes: CHECK_IN_BUFFER_MIN,
    centre: function (id) { return G.CENTRES.find(function (c) { return c.id === id; }) || null; }
  };
})(window.Grill = window.Grill || {});
