function isSerialSimulator({isPackaged, environment, argv}) {
    return !isPackaged && environment === 'development' && argv.includes('--serial-simulator');
}
function active() {
    const {app} = require('electron');
    // Preload has no main-process app object. Its explicit argument is supplied
    // only by the unpackaged development BrowserWindow below.
    return isSerialSimulator({isPackaged: app ? app.isPackaged : process.type !== 'renderer', environment: process.env.MODEL_ENV, argv: process.argv});
}
function dataRoot() {
    if (!active()) throw Error('Not a serial simulator process');
    const {app} = require('electron');
    if (app) return app.getPath('userData');
    const argument = process.argv.find(value => value.startsWith('--serial-simulator-data='));
    if (!argument) throw Error('Simulator preload data directory is missing');
    return argument.slice('--serial-simulator-data='.length);
}
module.exports = {isSerialSimulator, active, dataRoot};
