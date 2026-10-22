// Scientist's priority adjustment, native 0x5087d0. The word at RESEARCH +0x2a
// is a priority, not an icon. Counts 0x34/0x35/0x36 mean ground/air/all entities.
const DECLINED = [0, -4, -10, -18, -28, -40, -54, -70, -88, -100];

// counts: memo shared by one pass over the options (entities do not change during it).
export function researchScore(sim, owner, r, counts = new Map()) {
  const p = sim.players[owner],
    matches = (e, id) => id === 54 ? e.type < 52 : id === 52 ? sim.type(e).kind === 0 && !sim.airborne(e) :
      id === 53 ? sim.type(e).kind === 0 && sim.airborne(e) : (e.type === 51 ? 26 : e.type) === id,
    count = (id, mode = 5) => counts.get(id * 8 + mode) ?? counts.set(id * 8 + mode, [...sim.idMap.values()].filter(e => e.type < 52 && !e.hologram && matches(e, id) &&
      (mode === 3 ? e.killedBy === owner && e.owner !== owner : e.owner === owner &&
        (mode === 2 ? e.killedBy !== undefined : e.hp > 0 && !sim.isConstructionSite(e)))).length).get(id * 8 + mode),
    c = id => count(id),
    kills = count(52, 3) - count(53, 3),
    neutralMines = Object.values(p.knownMines ?? {}).filter(m => m.owner === 8).length,
    mines = sim.mineCount(owner),
    power = (nuclear, wind) => c(nuclear) * 3 + c(wind) +
      ((100 - (p.demand ? Math.trunc(p.energy * 100 / p.demand) : 100)) >> 1),
    weighted = pairs => pairs.reduce((sum, [id, weight]) => sum + c(id) * weight, 0),
    present = (type, weight, extra = 0) => c(type) ? c(type) * weight + extra : -100,
    nonzero = value => value || -100,
    intel = sim.intelCenter(owner), stats = p.intelStats ?? [0, 0, 0, 0],
    offense = stats[0] + 3 * stats[1], defense = 3 * stats[2] + stats[3];
  let value = 0;
  switch (r.id) {
    case 10: value = neutralMines ? 0 : -100; break;
    case 13: case 50: case 51: case 52: value = power(23, 22); break;
    case 25: value = sim.researched(owner, 35) ? c(3) * 3 : 0; break;
    case 26: value = (count(52, 2) + count(53, 2)) >> 1; break;
    case 27: value = mines - c(0) * 2; break;
    case 28: case 107:
      value = Math.trunc(((-2 * (c(34) + c(30)) - c(10) - c(6) - c(26)) * 5 -
        (c(33) * 3 + (c(27) + c(35) * 2) * 2 + c(3) + c(9)) * 3 -
        (c(2) + c(5) * 2) * 2 - (c(29) + c(7)) * 7 + c(54) * 15 - (c(42) + c(18)) * 30) / 10); break;
    case 29: value = mines >> 1; break;
    case 30: case 31: value = present(2, 2); break;
    case 32: case 34: value = present(8, 5); break;
    case 33: value = nonzero((c(8) + count(8, 2)) * 5); break;
    case 35: case 37: value = present(3, 3); break;
    case 36: value = present(11, 6); break;
    case 38: value = present(5, 8, kills); break;
    case 39: value = present(4, 10, -kills); break;
    case 40: value = present(9, 6, kills); break;
    case 41: value = present(9, 9, kills); break;
    case 42: value = present(6, 15); break;
    case 43: value = present(10, 15, -kills); break;
    case 44: value = present(10, 5); break;
    case 45: case 58: value = c(7) * 7; break;
    case 46: case 62: value = present(18, 4, -20); break;
    case 47: case 48: value = c(16) ? 0 : -100; break;
    case 49: value = nonzero((neutralMines + c(17) * 5) * 5); break;
    case 53: value = nonzero(weighted([[9,3],[3,3],[0,2],[5,4],[10,5]])); break;
    case 54: case 59: value = nonzero(weighted([[6,5],[4,5],[7,7]])); break;
    case 55: value = nonzero(weighted([[7,7],[6,5]])); break;
    case 56: value = nonzero(weighted([[9,3],[8,3],[1,3],[2,2],[0,2]])); break;
    case 57: value = nonzero(weighted([[6,5],[3,3]])); break;
    case 60: case 61: value = nonzero(weighted([[10,5],[4,5]])); break;
    case 63: value = nonzero(weighted([[10,5],[4,5],[9,3]])); break;
    case 64: value = nonzero(weighted([[9,3],[8,3]])); break;
    case 67: case 144: value = intel ? Math.min(100, offense * 8) : 0; break;
    case 69: case 146: value = intel ? Math.min(100, offense * 4) : 0; break;
    case 72: case 149: value = intel ? Math.min(100, defense * 8) : 0; break;
    case 74: case 151: value = intel ? Math.min(100, defense * 4) : 0; break;
    case 84: value = c(52) + c(53) - 10; break;
    case 91: value = neutralMines ? 0 : -100; break;
    case 93: case 128: case 129: case 130: value = power(48, 47); break;
    case 108: value = present(26, 5); break;
    case 109: case 110: case 111: value = present(32, 5); break;
    case 112: value = present(27, 6); break;
    case 113: value = present(27, 12, kills); break;
    case 114: case 115: value = present(28, 16, -kills); break;
    case 116: value = present(33, 27, kills); break;
    case 117: value = present(29, 14); break;
    case 118: value = present(34, 20, kills); break;
    case 119: value = present(30, 20); break;
    case 120: value = present(35, 12); break;
    case 121: case 122: value = c(45) ? (p.repairsStarted ?? 0) * 5 : -100; break;
    case 123: case 124: value = c(43) + c(42) ? (c(43) + c(42)) * 4 - 20 : -100; break;
    case 125: case 126: value = c(40) ? 0 : -100; break;
    case 127: value = nonzero((neutralMines + c(41) * 5) * 5); break;
    case 131: value = nonzero(weighted([[31,3],[27,6],[32,5],[26,5],[25,2]])); break;
    case 132: case 141: value = nonzero(weighted([[33,9],[30,10]])); break;
    case 133: value = nonzero(c(29) * 10); break;
    case 134: value = nonzero(weighted([[28,8],[30,10],[29,10],[27,6]])); break;
    case 135: value = nonzero(weighted([[30,10],[29,10]])); break;
    case 136: case 137: value = nonzero(weighted([[34,10],[35,12],[33,9]])); break;
    case 138: value = nonzero(weighted([[28,8],[30,10]])); break;
    case 139: value = nonzero(weighted([[33,9],[32,5]])); break;
    case 140: value = nonzero(weighted([[34,10],[35,12]])); break;
  }
  const declined = owner === sim.player ? (p.researchDeclined?.[r.id] ?? 0) : 0;
  return Math.max(1, (r.priority ?? r.icon ?? 0) + value + DECLINED[Math.min(9, declined)]);
}
