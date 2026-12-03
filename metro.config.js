// Learn more https://docs.expo.io/guides/customizing-metro
const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

const config = getDefaultConfig(__dirname);

config.resolver.extraNodeModules = {
  ...(config.resolver.extraNodeModules || {}),
  'react-dom': path.resolve(__dirname, 'src/shims/react-dom.js'),
};

const zustandCjsEntrypoints = {
  zustand: 'index.js',
  'zustand/middleware': 'middleware.js',
  'zustand/vanilla': 'vanilla.js',
};

const defaultResolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (platform === 'web' && zustandCjsEntrypoints[moduleName]) {
    return {
      type: 'sourceFile',
      filePath: path.resolve(__dirname, 'node_modules/zustand', zustandCjsEntrypoints[moduleName]),
    };
  }

  if (defaultResolveRequest) {
    return defaultResolveRequest(context, moduleName, platform);
  }
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
