'use strict';
// The hooks Core requires. All business code lives under src/.
const model = require('./src/model.cjs');
module.exports = {
  validateSeed: model.validateSeed,
  records: model.records,
  objects: model.objects,
  references: model.references,
  handleTool: require('./src/operations.cjs').handleTool,
  applyEvent: require('./src/events.cjs').applyEvent,
};
