import { describe, expect, it } from 'vitest';
import {
  PathError,
  isValidProjectPath,
  kindFromMime,
  normalizeProjectPath,
  sanitizeAssetName,
  slugify,
  splitExt,
  uniqueName,
  withExtensionFor,
} from './paths';
import { newId } from './ids';

describe('normalizeProjectPath', () => {
  it('normalises harmless variations', () => {
    expect(normalizeProjectPath('index.html')).toBe('index.html');
    expect(normalizeProjectPath('./scenes//intro.js')).toBe('scenes/intro.js');
    expect(normalizeProjectPath(' scenes\\intro.js ')).toBe('scenes/intro.js');
  });

  it.each([
    ['', 'required'],
    ['/abs.js', 'absolute'],
    ['../up.js', '".."'],
    ['a/../b.js', '".."'],
    ['a/./b.js', '".."'],
    ['dir/', 'folder'],
    ['c:/x.js', 'not allowed'],
    ['bad\u0000name.js', 'control'],
    ['a/'.repeat(9) + 'x.js', 'nested'],
    ['x'.repeat(201), 'too long'],
  ])('rejects %j', (input, message) => {
    expect(() => normalizeProjectPath(input)).toThrow(PathError);
    expect(() => normalizeProjectPath(input)).toThrow(message);
  });

  it('isValidProjectPath only accepts canonical paths', () => {
    expect(isValidProjectPath('scenes/a.js')).toBe(true);
    expect(isValidProjectPath('./scenes/a.js')).toBe(false);
    expect(isValidProjectPath('../a.js')).toBe(false);
  });
});

describe('names', () => {
  it('splits extensions sensibly', () => {
    expect(splitExt('hero.final.png')).toEqual(['hero.final', '.png']);
    expect(splitExt('README')).toEqual(['README', '']);
    expect(splitExt('.env')).toEqual(['.env', '']);
    expect(splitExt('voice/line.1/take')).toEqual(['voice/line.1/take', '']);
  });

  it('makes names unique case-insensitively', () => {
    expect(uniqueName('hero.png', [])).toBe('hero.png');
    expect(uniqueName('hero.png', ['HERO.png'])).toBe('hero-2.png');
    expect(uniqueName('hero.png', ['hero.png', 'hero-2.png'])).toBe('hero-3.png');
    expect(uniqueName('hero-2.png', ['hero-2.png'])).toBe('hero-3.png');
    expect(uniqueName('track', ['track'])).toBe('track-2');
  });

  it('sanitises uploaded file names', () => {
    expect(sanitizeAssetName('My Photo (1).JPG')).toBe('My-Photo-1.JPG');
    expect(sanitizeAssetName('../../etc/passwd')).toBe('etc/passwd');
    expect(sanitizeAssetName('voice/line 1.mp3')).toBe('voice/line-1.mp3');
    expect(sanitizeAssetName('???')).toBe('asset');
  });

  it('slugifies titles', () => {
    expect(slugify('My Cool Vidéo!')).toBe('my-cool-video');
    expect(slugify('   ')).toBe('codevid');
  });

  it('fixes extensions to match the mime type', () => {
    expect(withExtensionFor('clip', 'video/mp4')).toBe('clip.mp4');
    expect(withExtensionFor('clip.webm', 'video/mp4')).toBe('clip.mp4');
    expect(withExtensionFor('photo.jpeg', 'image/jpeg')).toBe('photo.jpeg');
    expect(withExtensionFor('voice.mp3', 'audio/wav')).toBe('voice.wav');
    expect(withExtensionFor('data.bin', 'application/x-unknown')).toBe('data.bin');
  });

  it('maps mime types to asset kinds', () => {
    expect(kindFromMime('image/png')).toBe('image');
    expect(kindFromMime('audio/mpeg')).toBe('audio');
    expect(kindFromMime('video/mp4; codecs=avc1')).toBe('video');
    expect(kindFromMime('application/json')).toBe('other');
  });
});

describe('newId', () => {
  it('produces distinct v4-shaped ids', () => {
    const ids = new Set(Array.from({ length: 100 }, newId));
    expect(ids.size).toBe(100);
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});
