import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { game } from '../public/ui/state.mjs';
import { level, volume } from '../public/ui/audio.mjs';

test('denied feedback uses the original voice sound, including repeated refusals', async () => {
  const fetched = [], gains = [], sources = [], notification = {};
  const originals = { Audio: globalThis.Audio, AudioContext: globalThis.AudioContext,
    document: globalThis.document, fetch: globalThis.fetch };
  globalThis.Audio = class {};
  globalThis.document = { getElementById: () => notification };
  globalThis.fetch = async url => {
    fetched.push(url);
    return { arrayBuffer: async () => new ArrayBuffer(0) };
  };
  const node = () => ({ connect() { return this; } });
  globalThis.AudioContext = class {
    state = 'running';
    decodeAudioData() { return {}; }
    createBufferSource() {
      const source = { ...node(), start() { this.started = true; }, stop() { this.stopped = true; } };
      sources.push(source);
      return source;
    }
    createChannelMerger() { return node(); }
    createGain() {
      const gain = { ...node(), gain: {} };
      gains.push(gain);
      return gain;
    }
  };
  const previousHud = game.hud, previousMessages = game.messages;
  try {
    const { deny, notify } = await import('../public/ui/feedback.mjs');
    for (const side of ['hum', 'rob']) {
      const hud = JSON.parse(fs.readFileSync(new URL(`../public/assets/interface/hud-${side}-640.json`, import.meta.url)));
      game.hud = { constant: offset => hud.layout[offset / 2] };
      game.messages = [];
      const before = sources.length;
      notify('Choose a building site.');
      assert.equal(sources.length, before, 'ordinary messages are silent');
      for (let i = 0; i < 2; i++) {
        deny('Insufficient credits');
        await new Promise(resolve => setImmediate(resolve));
      }
      assert.equal(game.messages.length, 2, 'repeated text is suppressed');
      assert.equal(sources.length, before + 2, 'each refused attempt plays a sound');
      assert.equal(sources.at(-2).stopped, true, 'replay restarts the same sound');
      assert.equal(sources.at(-1).started, true);
    }
    assert.deepEqual(fetched, ['/assets/audio/sound-1.wav']);
    assert.ok(gains.every(g => g.gain.value === level(volume.voices)));
  } finally {
    Object.assign(globalThis, originals);
    game.hud = previousHud;
    game.messages = previousMessages;
  }
});
