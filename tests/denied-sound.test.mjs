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
  let now = 0;
  globalThis.AudioContext = class {
    state = 'running';
    get currentTime() { return now; }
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
  const previousHud = game.hud, previousMessages = game.messages, previousManifest = game.manifest;
  // SOUND record 1: two copies (+4), no voice group (+0x18).
  game.manifest = { audio: [{ raw: [0, 1] }, { raw: [0, 2, 0, -1, 0, 0, 0, 10] }] };
  try {
    const { deny, notify } = await import('../public/ui/feedback.mjs');
    for (const side of ['hum', 'rob']) {
      const hud = JSON.parse(fs.readFileSync(new URL(`../public/assets/interface/hud-${side}-640.json`, import.meta.url)));
      game.hud = { constant: offset => hud.layout[offset / 2] };
      game.messages = [];
      const before = sources.length;
      notify('Choose a building site.');
      assert.equal(sources.length, before, 'ordinary messages are silent');
      const refuse = async () => {
        deny('Insufficient credits');
        await new Promise(resolve => setImmediate(resolve));
      };
      await refuse();
      now += 0.05;
      await refuse();
      assert.equal(game.messages.length, 2, 'repeated text is suppressed');
      assert.equal(sources.length, before + 1, 'a repeat within 12 ticks at the same volume is dropped (0x5427d0)');
      now += 0.1;
      await refuse();
      assert.equal(sources.length, before + 2, 'later, a second copy plays alongside');
      assert.equal(sources.at(-2).stopped, undefined);
      now += 0.1;
      await refuse();
      assert.equal(sources.length, before + 2, 'record +4 caps the copies');
      for (const source of sources) source.onended?.();
    }
    assert.deepEqual(fetched, ['/assets/audio/sound-1.wav']);
    assert.ok(gains.every(g => g.gain.value === level(volume.voices)));

    // Sounds 94 and 95 share the Tank's voice group (1): a line is dropped while another plays.
    game.manifest.audio[94] = game.manifest.audio[95] = { raw: [0, 1, 0, -1, 0, 0, 1] };
    const { uiSound } = await import('../public/ui/audio.mjs'),
      settle = () => new Promise(resolve => setImmediate(resolve)),
      before = sources.length;
    uiSound(94);
    await settle();
    uiSound(95);
    await settle();
    assert.equal(sources.length, before + 1, 'the second line is dropped');
    sources.at(-1).onended();
    uiSound(95);
    await settle();
    assert.equal(sources.length, before + 2, 'once the first ends, the next line plays');
  } finally {
    Object.assign(globalThis, originals);
    game.hud = previousHud;
    game.messages = previousMessages;
    game.manifest = previousManifest;
  }
});

