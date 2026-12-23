import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { onDisk, targetForFile } from './targets';

let root: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'blueprint-targets-'));
  await put('package.json', '{"dependencies":{"express":"5"},"devDependencies":{"vitest":"4"}}');
});
afterEach(() => rm(root, { recursive: true, force: true }));
const put = async (file: string, text: string) => {
  await mkdir(path.dirname(path.join(root, file)), { recursive: true });
  await writeFile(path.join(root, file), text);
};
const needs = async (file: string) => (await targetForFile(onDisk(root), file))?.needs?.what;

describe("in a project whose packages aren't installed", () => {
  test.each([
    ['nothing', "console.log('hello');"],
    ['parts of Node', "import fs from 'node:fs';\nconst os = require('os');"],
    ['a file beside it that asks for nothing', "import { cups } from './cups.js';"],
    ['two files that ask for each other', "import './round';"],
  ])('a script that asks for %s can run', async (_, text) => {
    await put('tools/cups.ts', 'export const cups = 2;');
    await put('tools/round.mjs', "import '../tools/brew.mjs';");
    await put('tools/brew.mjs', text);
    expect(await needs('tools/brew.mjs')).toBeUndefined();
  });
  test.each([
    ['a package', "import express from 'express';"],
    ['part of one', 'const { x } = require("express/lib/x");'],
    ['one that comes in late', "await import('express');"],
    ['a file that asks for one', "export * from './server';"],
    ['a name from tsconfig', "import { x } from '@/x';"],
  ])('a script that asks for %s needs them first', async (_, text) => {
    await put('tools/server/index.ts', "import express from 'express';");
    await put('tools/brew.mjs', text);
    expect(await needs('tools/brew.mjs')).toBe("the project's packages");
  });
  test('tests need what runs them', async () => {
    await put('tools/brew.test.ts', "import './cups';");
    expect(await needs('tools/brew.test.ts')).toBe("the project's packages");
    await put('tools/plain.test.mjs', "import test from 'node:test';");
    expect(await needs('tools/plain.test.mjs')).toBeUndefined();
  });
});
test('with the packages there, nothing is missing', async () => {
  await mkdir(path.join(root, 'node_modules'));
  await put('brew.mjs', "import express from 'express';");
  expect(await needs('brew.mjs')).toBeUndefined();
});
