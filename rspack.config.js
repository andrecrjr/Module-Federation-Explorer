'use strict';

const path = require('path');
const rspack = require('@rspack/core');

/**@type {import('@rspack/cli').Configuration}*/
const config = {
  target: 'node',

  entry: {
    extension: './src/index.ts',
    mfx: './src/cli.ts'
  },
  output: {
    path: path.resolve(__dirname, 'dist'),
    filename: '[name].js',
    libraryTarget: 'commonjs2'
  },
  devtool: 'source-map',
  externals: {
    vscode: 'commonjs vscode'
  },
  plugins: [
    new rspack.BannerPlugin({
      banner: '#!/usr/bin/env node',
      raw: true,
      include: /mfx\.js$/
    })
  ],
  resolve: {
    extensions: ['.ts', '.js']
  },
  module: {
    rules: [
      {
        test: /\.ts$/,
        exclude: /node_modules/,
        loader: 'builtin:swc-loader',
        options: {
          jsc: {
            parser: {
              syntax: 'typescript'
            }
          }
        },
        type: 'javascript/auto'
      }
    ]
  }
};

module.exports = env => ({
  ...config,
  entry:
    env?.target === 'cli'
      ? { mfx: config.entry.mfx }
      : env?.target === 'extension'
        ? { extension: config.entry.extension }
        : config.entry
});
