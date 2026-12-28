// Where things live, from source (npm start) and from inside Huddle.app.
//   source:   menubar/main.js, ../pipe, listen/HuddleListen.app, keys/HuddleKeys.app
//   packaged: Contents/Resources/app.asar (this folder), Contents/Resources/pipe, Contents/Helpers/*.app
// The pipe and the helper apps are real files outside app.asar: they are run by other programs (Claude Code, `open`).
const path = require('node:path');

const packaged = path.basename(__dirname) === 'app.asar';
const pipe = path.join(__dirname, '..', 'pipe'); // right in both layouts
const helpers = packaged ? path.join(__dirname, '..', '..', 'Helpers') : null;

module.exports = {
  packaged,
  pipe,
  server: path.join(pipe, 'server.js'),
  deliver: path.join(pipe, 'deliver.js'),
  listenApp: packaged ? path.join(helpers, 'HuddleListen.app') : path.join(__dirname, 'listen', 'HuddleListen.app'),
  keysApp: packaged ? path.join(helpers, 'HuddleKeys.app') : path.join(__dirname, 'keys', 'HuddleKeys.app'),
};
