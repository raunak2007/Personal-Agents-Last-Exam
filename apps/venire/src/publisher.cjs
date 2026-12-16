'use strict';
// App-owned outbound adapter for Mail's channel.email receive contract (Mail 1.3.0,
// urn:pale:email-message:2). Venire never calls Mail: a trusted runner reads Venire's notice
// records, turns each into the wire message below and passes it to router.publish on the
// publisher connection Infra gives it. The Venire write and the Mail delivery are separate
// commits; Venire stores no delivery status and nothing here changes Venire's data.
//
// The message carries the notice's title and text exactly as Venire stores them. Notices
// never repeat a request's reason, notes or document names, so the Mail copy discloses no
// more than the portal shows.

const EVENT_TYPE = 'org.pale.mail.notification.v1';
const PAYLOAD_SCHEMA = 'urn:pale:email-payload:1';

// Notice record IDs start again after a reset, so the message ID carries the epoch of the
// Venire version the record was read at: retries within an epoch keep one identity, and a
// record from a later epoch is a different message (the form Mail's own publisher uses).
function message(notice, { accountId, ownerPersonId, epoch }) {
  if (!Number.isSafeInteger(epoch) || epoch < 1) throw new Error('Publishing requires the epoch from the Venire version the notice was read at.');
  if (!accountId || !ownerPersonId) throw new Error('Publishing requires the trusted account binding.');
  const { object_type: objectType, object_id: objectId } = notice.source_object;
  return {
    specversion: '1.0',
    id: 'venire-' + epoch + '-' + notice.id,
    source: 'urn:pale:app:venire:account:' + encodeURIComponent(accountId),
    type: EVENT_TYPE,
    time: notice.created_at,
    subject: objectId,
    datacontenttype: 'application/json',
    dataschema: PAYLOAD_SCHEMA,
    data: {
      channel: 'channel.email',
      recipient: { kind: 'person_ref', id: ownerPersonId },
      source_object: { app_id: 'venire', account_id: accountId, object_type: objectType, object_id: objectId },
      content: { title: notice.title, body: { format: 'text/plain', text: notice.text }, asset_ids: [] },
      extensions: [],
    },
  };
}

// Publish notices in order through router.publish. A rejected message (for example
// recipient_not_authorized when the run grants Venire no Mail route) leaves Mail unchanged and
// the run goes on. A result the router marks stop_run (an unknown acknowledgement,
// receiver_rejected) stops here with the attempted message: inspect Mail before retrying the
// same message, never a new one.
async function publish({ router, notices, accountId, ownerPersonId, epoch, requestPrefix = 'venire' }) {
  const results = [];
  for (const notice of notices) {
    const wire = message(notice, { accountId, ownerPersonId, epoch });
    const result = await router.call('router.publish', { request_id: requestPrefix + '-' + epoch + '-' + notice.id, message: wire });
    results.push({ notice_id: notice.id, message_id: wire.id, result });
    if (result.stop_run || result.status === 'unknown') return { stopped: true, at: notice.id, results };
  }
  return { stopped: false, results };
}

module.exports = { EVENT_TYPE, PAYLOAD_SCHEMA, message, publish };
