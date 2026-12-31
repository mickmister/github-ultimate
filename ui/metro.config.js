const { getDefaultConfig } = require("expo/metro-config");

require('node:child_process').execFileSync(process.execPath, [require('node:path').resolve(__dirname, 'scripts/build-native-chat.mjs')], { stdio: 'inherit' });
require('node:child_process').execFileSync(process.execPath, [require('node:path').resolve(__dirname, 'scripts/prepare-pilot-assets.mjs')], { stdio: 'inherit' });
const { withUniwindConfig } = require("uniwind/metro");

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname);
const path = require('node:path');

config.watchFolders = [path.resolve(__dirname, '..')];
// Shared source resolves against the independent Expo production closure first.
config.resolver.nodeModulesPaths = [path.resolve(__dirname, 'node_modules'), path.resolve(__dirname, '../node_modules')];

config.resolver.resolveRequest = (context, moduleName, platform) => {
  // Identical CSS and inlined UI fonts for web and native Expo DOM bundles.
  if (moduleName === '@excalidraw/excalidraw/index.css') return { type: 'sourceFile', filePath: path.resolve(__dirname, '.generated/pilot-editor.css') };

  if (moduleName === '@mickmister/workflow-tools/definitions') return { type: 'sourceFile', filePath: path.resolve(__dirname, '.generated/workflow-definitions.mjs') };

  if (moduleName.endsWith('/hosted/pi-chat-core') && platform !== 'web') return { type: 'sourceFile', filePath: path.resolve(__dirname, '.generated/pi-chat.mjs') };

  if (
    platform === "web" &&
    ["@expo/ui/swift-ui", "@expo/ui/swift-ui/modifiers"].includes(moduleName)
  ) {
    return {
      type: "empty",
    };
  }

  return context.resolveRequest(context, moduleName === 'hyparquet' ? 'hyparquet/src/index.js' : moduleName, platform);
};

module.exports = withUniwindConfig(config, {
  cssEntryFile: "./src/global.css",
  debug: true,
});
