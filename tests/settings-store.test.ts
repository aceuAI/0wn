import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SettingsStore, defaultSettings, expandPath } from '../server/settings-store.js';
import { pathIsInside } from '../server/system-service.js';

function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), '0wn-test-'));
}

test('defaults point at Downloads and resume on launch', () => {
  const settings = defaultSettings();
  const downloads = path.join(os.homedir(), 'Downloads');
  assert.equal(settings.folders.files, downloads);
  assert.equal(settings.folders.video, downloads);
  assert.equal(settings.resumeOnStart, true);
  assert.equal(settings.speedLimit, 0);
  assert.ok(settings.filenameTemplate.includes('%(ext)s'));
});

test('valid folders are created, expanded and persisted', () => {
  const dir = tempDir();
  const target = path.join(dir, 'media', 'video');
  const store = new SettingsStore(dir);

  const result = store.update({ folders: { video: target } });
  assert.equal(result.ok, true);
  assert.ok(fs.existsSync(target), 'folder should be created');
  assert.equal(store.settings.folders.video, path.resolve(target));

  const reloaded = new SettingsStore(dir);
  assert.equal(reloaded.settings.folders.video, path.resolve(target));
});

test('invalid values are rejected with field errors and change nothing', () => {
  const dir = tempDir();
  const store = new SettingsStore(dir);
  const before = store.settings;

  const result = store.update({ speedLimit: 'lots', maxActiveDownloads: 99, filenameTemplate: 'no-extension' });
  assert.equal(result.ok, false);
  if (!result.ok) {
    const fields = result.errors.map((error) => error.field);
    assert.ok(fields.includes('speedLimit'));
    assert.ok(fields.includes('maxActiveDownloads'));
    assert.ok(fields.includes('filenameTemplate'));
  }
  assert.deepEqual(store.settings, before);
});

test('non-string and relative folders are rejected', () => {
  const dir = tempDir();
  const store = new SettingsStore(dir);

  const nonString = store.update({ folders: { files: 123 } });
  assert.equal(nonString.ok, false);

  const relative = store.update({ folders: { files: 'media/downloads' } });
  assert.equal(relative.ok, false);
});

test('legacy downloadFolder maps to the files folder', () => {
  const dir = tempDir();
  const target = path.join(dir, 'legacy');
  const store = new SettingsStore(dir);

  const result = store.update({ downloadFolder: target });
  assert.equal(result.ok, true);
  assert.equal(store.settings.folders.files, path.resolve(target));
});

test('recent folders are de-duplicated case-insensitively and capped', () => {
  const dir = tempDir();
  const store = new SettingsStore(dir);

  store.addRecentFolder(path.join(dir, 'One'));
  store.addRecentFolder(path.join(dir, 'One'));
  assert.equal(store.settings.recentFolders.length, 1);

  for (let i = 0; i < 12; i++) {
    store.addRecentFolder(path.join(dir, `Folder${i}`));
  }
  assert.equal(store.settings.recentFolders.length, 8);
  assert.equal(store.settings.recentFolders[0], path.join(dir, 'Folder11'));
});

test('environment variables in paths are expanded', () => {
  process.env.OWN_TEST_FOLDER = path.join(os.tmpdir(), '0wn-expanded');
  const expanded = expandPath('%OWN_TEST_FOLDER%');
  assert.equal(path.normalize(expanded), path.normalize(process.env.OWN_TEST_FOLDER));
});

test('pathIsInside accepts the root and children only', () => {
  const root = path.join(os.tmpdir(), '0wn-root');
  assert.equal(pathIsInside(root, root), true);
  assert.equal(pathIsInside(path.join(root, 'a', 'b'), root), true);
  assert.equal(pathIsInside(path.join(os.tmpdir(), '0wn-root-other'), root), false);
});

test('garbage settings file falls back to defaults instead of crashing', () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'settings.json'), '{ not json', 'utf8');
  const store = new SettingsStore(dir);
  assert.equal(store.settings.folders.files, defaultSettings().folders.files);
});
