// Original WAV playback; effect enablement is deliberately independent of music.
export class GameAudio {
  constructor(
    routes,
    {
      base = '/assets/',
      enabled = true,
      volume = 0.65,
      audible = () => true,
      position = () => ({ pan: 0, gain: 1 }),
      contextFactory = () => new (globalThis.AudioContext || globalThis.webkitAudioContext)(),
      fetcher = globalThis.fetch,
    } = {},
  ) {
    this.routes = routes;
    this.base = base;
    this.enabled = enabled;
    this.volume = volume;
    this.audible = audible;
    this.position = position;
    this.contextFactory = contextFactory;
    this.fetcher = fetcher;
    this.context = null;
    this.master = null;
    this.buffers = new Map();
    this.active = new Set();
    this.counters = new Map();
    this.lastEffect = new Map();
    this.voice = null;
    this.voiceRequest = 0;
    this.played = 0;
    this.failed = 0;
    this.disposed = false;
  }
  async unlock() {
    if (this.disposed) return false;
    try {
      if (!this.context) {
        this.context = this.contextFactory();
        this.master = this.context.createGain();
        this.master.gain.value = this.enabled ? this.volume : 0;
        this.master.connect(this.context.destination);
      }
      if (this.context.state === 'suspended') await this.context.resume();
      return this.context.state === 'running';
    } catch {
      return false;
    }
  }
  setEnabled(value) {
    this.enabled = Boolean(value);
    if (this.master) this.master.gain.value = this.enabled ? this.volume : 0;
    if (!this.enabled) this.stop();
  }
  setVolume(value) {
    this.volume = Math.max(0, Math.min(1, Number(value) || 0));
    if (this.master) this.master.gain.value = this.enabled ? this.volume : 0;
  }
  async buffer(id, section = 'sound') {
    const key = `${section}:${id}`;
    if (!this.buffers.has(key)) {
      const pending = (async () => {
        const response = await this.fetcher(`${this.base}audio/${section}-${id}.wav`);
        if (!response.ok) throw new Error(`Missing original audio ${key}`);
        return this.context.decodeAudioData(await response.arrayBuffer());
      })();
      this.buffers.set(key, pending);
      pending.catch(() => this.buffers.delete(key));
    }
    return this.buffers.get(key);
  }
  next(type, kind) {
    const list = this.routes?.units?.[type]?.[kind];
    if (!list?.length) return null;
    const key = `${type}:${kind}`,
      index = this.counters.get(key) || 0,
      id = list[index % list.length];
    this.counters.set(key, (index + 1) % list.length);
    // Original order/attack lists share lines and advance the other list to
    // avoid repeating the same acknowledgement on alternating commands.
    const other = kind === 'order' ? 'attackOrder' : kind === 'attackOrder' ? 'order' : null;
    if (other) {
      const choices = this.routes.units[type][other],
        otherKey = `${type}:${other}`,
        cursor = this.counters.get(otherKey) || 0;
      if (choices?.[cursor] === id) this.counters.set(otherKey, (cursor + 1) % choices.length);
    }
    return id;
  }
  select(type) {
    return this.say(type, 'select');
  }
  order(type, kind = 'move') {
    return this.say(type, kind === 'attack' || kind === 'attackMove' ? 'attackOrder' : 'order');
  }
  say(type, kind) {
    if (!this.enabled || this.disposed) return Promise.resolve(false);
    const id = this.next(type, kind);
    return id === null ? Promise.resolve(false) : this.play(id, { voice: true });
  }
  click() {
    return this.play(0, { section: 'sound_menu', gain: 0.45 });
  }
  event(event) {
    if (!this.enabled || this.disposed || !this.audible(event)) return Promise.resolve(false);
    if (event.kind === 'ready') return this.say(event.type, 'ready');
    const effect =
      event.kind === 'impact'
        ? this.routes?.effects?.[this.routes?.effects?.[event.projectile]?.impactType]
        : this.routes?.effects?.[event.kind === 'fire' ? event.projectile : event.effectType];
    const choices = effect?.spawn;
    if (!choices?.length) return Promise.resolve(false);
    const id = choices[Math.floor(Math.random() * choices.length)],
      spatial = this.position(event) || {};
    return this.play(id, { pan: spatial.pan ?? 0, gain: spatial.gain ?? 1 });
  }
  async play(id, { voice = false, section = 'sound', pan = 0, gain = 1 } = {}) {
    if (!this.enabled || this.disposed || !Number.isInteger(id) || id < 0 || id === 65535)
      return false;
    const ticket = voice ? ++this.voiceRequest : null;
    // Browsers require this to run from a user gesture at least once.
    if (!this.context || this.context.state !== 'running') return false;
    const context = this.context,
      now = context.currentTime,
      key = `${section}:${id}`;
    if (!voice) {
      if (now - (this.lastEffect.get(key) ?? -Infinity) < 0.06 || this.active.size >= 24)
        return false;
      this.lastEffect.set(key, now);
    }
    try {
      const buffer = await this.buffer(id, section);
      if (
        this.disposed ||
        !this.enabled ||
        context.state !== 'running' ||
        (voice && ticket !== this.voiceRequest) ||
        (!voice && context.currentTime - now > 0.75)
      )
        return false;
      if (!voice && this.active.size >= 24) return false;
      if (voice && this.voice) {
        try {
          this.voice.stop();
        } catch {}
      }
      const source = context.createBufferSource(),
        volume = context.createGain();
      source.buffer = buffer;
      volume.gain.value = Math.max(0, Math.min(1, gain)) * (voice ? 1 : 0.72);
      source.connect(volume);
      let panner = null;
      if (!voice && context.createStereoPanner) {
        panner = context.createStereoPanner();
        panner.pan.value = Math.max(-1, Math.min(1, pan));
        volume.connect(panner);
        panner.connect(this.master);
      } else volume.connect(this.master);
      source.onended = () => {
        this.active.delete(source);
        if (this.voice === source) this.voice = null;
        source.disconnect();
        volume.disconnect();
        panner?.disconnect();
      };
      this.active.add(source);
      if (voice) this.voice = source;
      source.start();
      this.played++;
      return true;
    } catch {
      this.failed++;
      return false;
    }
  }
  stop() {
    this.voiceRequest++;
    for (const source of this.active) {
      try {
        source.stop();
      } catch {}
    }
    this.active.clear();
    this.voice = null;
  }
  async destroy() {
    this.disposed = true;
    this.stop();
    this.buffers.clear();
    await this.context?.close();
  }
}
