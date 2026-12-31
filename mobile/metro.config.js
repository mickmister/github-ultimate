const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { getDefaultConfig } = require('expo/metro-config');

// Every native build/export regenerates this from the installed pinned package.
// Prebundling removes unused Node imports before Metro traverses the graph.
execFileSync(process.execPath, [path.resolve(__dirname, '../scripts/build-mobile-workflow.mjs')], { stdio: 'inherit' });
const config = getDefaultConfig(__dirname);

// Portable protocol lives beside the extension source, outside the app root.
config.watchFolders = [...(config.watchFolders ?? []), path.resolve(__dirname, '..')];
config.maxWorkers = 2;

// The writer imports hyparquet's root, whose default export includes Node fs.
// Select its portable entry explicitly for native, just as browser bundlers do.
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName === '@mickmister/workflow-tools/definitions') return { type: 'sourceFile', filePath: path.resolve(__dirname, '.generated/workflow-definitions.mjs') };

  return context.resolveRequest(context, moduleName === 'hyparquet' ? 'hyparquet/src/index.js' : moduleName, platform);
};

module.exports = config;
