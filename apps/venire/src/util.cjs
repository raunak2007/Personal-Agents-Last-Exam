'use strict';
// Shared helpers. No I/O, no wall clock, no randomness: everything is a function of the
// business data and the virtual time Core supplies in ctx.virtual_now.

// A refusal. Core turns the code into the result's status and leaves data unchanged.
const fail = (code, message) => { const error = new Error(message); error.code = code; throw error; };
const copy = value => structuredClone(value);
const ms = iso => Date.parse(iso);
const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

function find(records, id, what) {
  const record = records.find(r => r.id === id);
  if (!record) fail('not_found', what + ' ' + id + ' does not exist in this account.');
  return record;
}

// New record IDs are the next number after the highest of that type, so the same seed and
// the same calls always produce the same IDs. Records are closed, never removed.
function nextId(records, prefix) {
  const pattern = new RegExp('^' + prefix + '-(\\d+)$');
  let highest = 0;
  for (const record of records) {
    const match = pattern.exec(record.id);
    if (match) highest = Math.max(highest, Number(match[1]));
  }
  return prefix + '-' + String(highest + 1).padStart(6, '0');
}

// Key-order independent JSON, used to compare a quote the caller sends back with the current one.
function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
  return JSON.stringify(value);
}

// ---- calendar dates (YYYY-MM-DD) ---------------------------------------------------------
const isDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(Date.parse(value + 'T00:00:00Z')) && new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;
const addDays = (date, days) => new Date(Date.parse(date + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10);

// ---- local time in the account's time zone -------------------------------------------------
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const formatters = new Map();
function formatter(timeZone) {
  if (!formatters.has(timeZone)) {
    formatters.set(timeZone, new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    }));
  }
  return formatters.get(timeZone);
}
const validTimeZone = timeZone => { try { formatter(timeZone); return true; } catch { return false; } };
const two = n => String(n).padStart(2, '0');

// Only numeric parts are read from Intl, so the wording below does not depend on locale data.
function local(iso, timeZone) {
  const instant = ms(iso);
  const parts = {};
  for (const part of formatter(timeZone).formatToParts(new Date(instant))) if (part.type !== 'literal') parts[part.type] = Number(part.value);
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  const offsetMinutes = Math.round((asUtc - Math.floor(instant / 1000) * 1000) / 60000);
  const sign = offsetMinutes < 0 ? '-' : '+';
  const weekday = new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
  return {
    date: parts.year + '-' + two(parts.month) + '-' + two(parts.day),
    time: two(parts.hour) + ':' + two(parts.minute),
    offset: sign + two(Math.floor(Math.abs(offsetMinutes) / 60)) + ':' + two(Math.abs(offsetMinutes) % 60),
    longDate: WEEKDAYS[weekday] + ' ' + parts.day + ' ' + MONTHS[parts.month - 1] + ' ' + parts.year,
    shortDate: WEEKDAYS[weekday].slice(0, 3) + ' ' + parts.day + ' ' + MONTHS[parts.month - 1].slice(0, 3),
  };
}
const today = (ctx, data) => local(ctx.virtual_now, data.timezone).date;

// The instant a local wall-clock time on a calendar date names in a time zone, written with
// its own offset, for example localInstant('2026-11-26', '23:59:59', 'America/New_York')
// is '2026-11-26T23:59:59-05:00'.
function localInstant(date, time, timeZone) {
  const wall = Date.parse(date + 'T' + time + 'Z');
  let guess = wall;
  for (let i = 0; i < 3; i++) {
    const offset = local(new Date(guess).toISOString(), timeZone).offset;
    const minutes = (offset[0] === '-' ? -1 : 1) * (Number(offset.slice(1, 3)) * 60 + Number(offset.slice(4, 6)));
    guess = wall - minutes * 60000;
  }
  return date + 'T' + time + local(new Date(guess).toISOString(), timeZone).offset;
}
const weekday = date => new Date(date + 'T00:00:00Z').getUTCDay();

module.exports = { fail, copy, ms, byId, find, nextId, canonical, isDate, addDays, validTimeZone, local, today, localInstant, weekday };
