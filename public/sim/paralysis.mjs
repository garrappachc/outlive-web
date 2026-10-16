// Entity +0x85 is one unsigned 16-bit counter shared by Freeze Devices
// (0x4f2940) and Lock Buildings (0x486ab0). It counts 5 Hz ticks.
export const paralysis = {
  locked(e) {
    return !!e.paralysis;
  },
  setParalysis(e, ticks) {
    e.paralysis = ticks & 0xffff;
    delete e.lockedUntil;
    // Lock Buildings immediately disconnects the target from its grid.
    if (this.type(e).kind === 1) this.updatePower();
  },
  // 0x4de390 runs after maintenance/ability charging and before the slow
  // state dispatch. Work resumes on the tick which decrements 1 to 0.
  paralysisTick(e) {
    if (!e.paralysis) return;
    e.paralysis = (e.paralysis - 1) & 0xffff;
    if (
      !e.paralysis &&
      this.type(e).kind === 1 &&
      e.hp > 0 &&
      !this.isConstructionSite(e) &&
      !e.demolishing
    )
      this.updatePower();
  },
};
