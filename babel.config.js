module.exports = function (api) {
  api.cache(true);

  return {
    presets: [
      [
        'babel-preset-expo',
        {
          // Metro emits classic deferred scripts for SPA output, so third-party
          // ESM dependencies cannot retain bare import.meta syntax at runtime.
          unstable_transformImportMeta: true,
        },
      ],
    ],
    overrides: [
      {
        // WatermelonDB uses legacy TypeScript decorators on model fields. Scope
        // these transforms to the local models so they do not reorder TypeScript
        // handling in Expo/RN packages that use modern declare-only class fields.
        test: /src[\\/]db[\\/]models[\\/].*\.ts$/,
        plugins: [
          [require('@babel/plugin-proposal-decorators'), { legacy: true }],
          [require('@babel/plugin-transform-class-properties'), { loose: true }],
        ],
      },
    ],
  };
};
