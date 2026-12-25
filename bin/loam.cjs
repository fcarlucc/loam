#!/usr/bin/env node
// The `loam` command of the npm package. Kept to what a very old Node can still read, so that someone with
// one is told what to install instead of seeing a syntax error: the rest is in scripts/cli.mjs.
"use strict";

var version = process.versions.node.split(".").map(Number);
var major = version[0];
var minor = version[1];
// Loam keeps its chats with node:sqlite, which needs a Node whose SQLite has full-text search:
// 22.16 or later on the 22 line, or 24 and later (no 23 has it).
var supported = major >= 24 || (major === 22 && minor >= 16);
if (!supported) {
  console.error(
    "Loam needs Node.js 24 or later, or 22 from 22.16 on, and this is " + process.versions.node + ".\n" + "Install the current version from https://nodejs.org and run the command again.",
  );
  process.exit(1);
}

import("../scripts/cli.mjs")
  .then(function (cli) {
    return cli.main();
  })
  .catch(function (error) {
    console.error(error);
    process.exit(1);
  });
