'use strict';
// A quote is the terms and cost at ctx.virtual_now. Previews are reads and store nothing.
// The matching confirm carries the quote back unchanged; Venire recomputes it at the
// confirm's own time and commits only if the terms still match. A quote has no expiry.
const { fail, ms, canonical } = require('./util.cjs');

function assertSameQuote(ctx, sent, current) {
  const terms = quote => canonical({ ...quote, quoted_at: null });
  if (terms(sent) !== terms(current) || !(ms(sent.quoted_at) <= ms(ctx.virtual_now))) {
    // Core's refusal carries only a status and a message, so the current terms go in the
    // message. The preview tool returns the same quote in structured form.
    fail('quote_changed', 'The quote no longer matches the current terms. Current quote: ' + JSON.stringify(current));
  }
}

module.exports = { assertSameQuote };
