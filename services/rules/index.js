const cutthroatRules = require('./cutthroatRules');

function getRules(mode) {
  if (mode === 'cutthroat') return cutthroatRules;
  throw new Error(`Unsupported game mode: ${mode}`);
}

module.exports = { getRules };
