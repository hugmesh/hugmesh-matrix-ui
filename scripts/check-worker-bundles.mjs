#!/usr/bin/env node
// A worker cannot use the page's import map, so a bundle that still imports a
// shared package by name ("@angular/core") never starts. That silently switched
// face tracking off. Runs after every build of the matrix app.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2] ?? 'dist/matrix/browser';
const workers = readdirSync(dir).filter((name) => /^worker-.*\.js$/.test(name));
if (!workers.length) {
  console.error(`check-worker-bundles: no worker bundle in ${dir}; the face tracker should be one`);
  process.exit(1);
}
let bad = 0;
for (const name of workers) {
  const source = readFileSync(join(dir, name), 'utf8');
  const packages = [...source.matchAll(/\b(?:import|export)\s*(?:[\w$*\s{},]*?\bfrom\s*)?(["'])([^"'./][^"']*)\1/g)]
    .map((m) => m[2]).filter((p) => !/^(?:https?|blob|data):/.test(p));
  if (packages.length) {
    bad++;
    console.error(`${name} imports ${[...new Set(packages)].join(', ')}: a worker cannot load a package by name`);
  }
}
process.exit(bad ? 1 : 0);
