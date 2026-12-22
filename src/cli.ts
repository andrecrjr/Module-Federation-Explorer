#!/usr/bin/env node
import { runMfxCli } from './cli/run';

const packageMetadata = require('../package.json') as { version: string };
void runMfxCli(process.argv.slice(2), packageMetadata.version).then(code => {
  process.exitCode = code;
});
