const path = require('node:path');
const { getDefaultConfig } = require("expo/metro-config");
const { withUniwindConfig } = require("uniwind/metro");

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname);

config.watchFolders = [path.resolve(__dirname, '..')];
config.maxWorkers = 2;
// Shared sources live outside this isolated package. Resolve their dependencies
// against UI's declared install; package-internal pnpm resolution stays enabled.
config.resolver.nodeModulesPaths = [path.resolve(__dirname, 'node_modules')];
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName === '@earendil-works/pi-ai') return { type: 'sourceFile', filePath: path.join(__dirname, 'native/pi-ai.ts') };
  if (context.originModulePath.includes('@earendil-works') && moduleName === '../models.js') return { type: 'sourceFile', filePath: path.join(__dirname, 'native/pi-model-helpers.js') };
  if (context.originModulePath.includes('@earendil-works') && moduleName.endsWith('provider-env.js')) return { type: 'sourceFile', filePath: path.join(__dirname, 'native/provider-env.ts') };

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
