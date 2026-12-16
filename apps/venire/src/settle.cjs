'use strict';
// Venire has no scheduler and accepts no clock event. Reads derive anything time-dependent
// from ctx.virtual_now without storing it. Every write and every event calls settle() first,
// which stores what has fallen due, in the same commit, before the call does its own work.
// Today that is one thing: a request waiting for documents that did not arrive in time is
// denied, as the court's rule says, and a deferral's seat is released.
const { ms } = require('./util.cjs');
const { documentsDue, lapsed } = require('./court.cjs');
const notices = require('./notices.cjs');

function settle(ctx, data) {
  const due = data.service_requests
    .filter(r => lapsed(ctx, data, r))
    .sort((a, b) => ms(documentsDue(data, a)) - ms(documentsDue(data, b)) || (a.id < b.id ? -1 : 1));
  for (const request of due) {
    // Stamp the moment it fell due, not the moment a later call happened to store it.
    const at = documentsDue(data, request);
    Object.assign(request, { status: 'denied', decided_by: 'deadline', decided_at: at, updated_at: at });
    if (request.kind === 'deferral') data.deferral_dates.find(d => d.id === request.deferral_date_id).seats_left += 1;
    notices.requestDecided(ctx, data, request, { type: 'deadline', id: request.id }, at);
  }
  return data;
}

module.exports = { settle };
