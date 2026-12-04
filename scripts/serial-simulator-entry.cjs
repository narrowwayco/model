const {app} = require('electron');
const path = require('node:path');
const fs = require('node:fs');
if (app.isPackaged) throw Error('Serial simulator launcher is development-only.');
process.env.MODEL_ENV = 'development';
process.env.NODE_ENV = 'development';
if (!process.argv.includes('--serial-simulator')) process.argv.push('--serial-simulator');
app.setName('model-serial-simulator-test');
const root = path.join(app.getPath('appData'), 'model-serial-simulator-test');
fs.mkdirSync(root, {recursive:true});
app.setPath('userData', root);
app.setPath('sessionData', path.join(root, 'session'));
// Replace port names in memory, not in the production config file.
const serial = require('../src/serial/config');
serial.ports[0].path = 'COM21';
serial.ports[2].path = 'COM23';
serial.ports[3].path = 'COM24';
require('../src/main');
