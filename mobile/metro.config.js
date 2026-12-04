const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');
const config = getDefaultConfig(__dirname);
// Portable protocol lives beside the extension source, outside the app root.
config.watchFolders = [...(config.watchFolders ?? []), path.resolve(__dirname, '..')];
config.maxWorkers = 2;
// The writer imports hyparquet's root, whose default export includes Node fs.
// Select its portable entry explicitly for native, just as browser bundlers do.
config.resolver.resolveRequest = (context, moduleName, platform) =>
  context.resolveRequest(context, moduleName === 'hyparquet' ? 'hyparquet/src/index.js' : moduleName, platform);
module.exports = config;
