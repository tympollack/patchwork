#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const expectedSdkMajor = 55;
const requiredPackages = ['expo', 'babel-preset-expo', 'jest-expo'];
const optionalPackages = ['expo-modules-core', '@expo/cli', '@expo/metro-config'];

function packageJsonPath(name) {
  const parts = name.split('/');
  const direct = path.join(root, 'node_modules', ...parts, 'package.json');
  if (fs.existsSync(direct)) return direct;
  return path.join(root, 'node_modules', 'expo', 'node_modules', ...parts, 'package.json');
}

function installedVersion(name) {
  const packagePath = packageJsonPath(name);
  if (!fs.existsSync(packagePath)) return null;
  return JSON.parse(fs.readFileSync(packagePath, 'utf8')).version;
}

const rows = [];
const missing = [];
for (const name of [...requiredPackages, ...optionalPackages]) {
  const version = installedVersion(name);
  if (version == null) {
    if (requiredPackages.includes(name)) missing.push(name);
    continue;
  }
  rows.push({ name, version, major: Number(version.split('.')[0]) });
}

if (missing.length > 0) {
  console.error(`✗ Expo SDK alignment check could not inspect required packages: ${missing.join(', ')}`);
  process.exit(1);
}

const mismatches = rows.filter((row) => row.major !== expectedSdkMajor);
if (mismatches.length > 0) {
  console.error(`✗ Expo SDK alignment check failed: expected SDK major ${expectedSdkMajor}.`);
  for (const row of rows) {
    console.error(`  ${row.name}: ${row.version}`);
  }
  console.error('A transitive security update can unlock only part of the Expo toolchain. Patch within the current SDK line, or update the SDK deliberately and raise expectedSdkMajor in the same PR.');
  process.exit(1);
}

console.log(`✓ Expo SDK dependency alignment: ${rows.length} packages on major ${expectedSdkMajor}`);
