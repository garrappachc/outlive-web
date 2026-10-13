import { CARRIERS } from '../sim/transport.mjs';

// 0x456a10 explicitly includes live and dead trees in click-to-attack dispatch.
export function attackClickTarget(target, player) {
  return !!target && ((target.owner < 8 && target.owner !== player) ||
    (target.type >= 224 && target.type <= 254));
}

// Native right-click dispatch 0x456a10. Return null for the ordinary map command.
// A single selected carrier picks up; selected ground units board a clicked carrier.
export function contextCommand(sim, selected, target) {
  if (!target || target.owner !== sim.player) return null;
  const own = selected.map(id => sim.entity(id)).filter(e => e?.owner === sim.player);
  if (!own.length) return null;
  const groundUnit = e => sim.type(e).kind === 0 && sim.type(e).ground &&
    !(e.type >= 54 && e.type <= 62);
  if (own.length === 1 && CARRIERS[own[0].type] !== undefined && groundUnit(target))
    return sim.pickUp(own[0].id, target.id);
  if (CARRIERS[target.type] !== undefined && own.some(groundUnit))
    return sim.loadUnits(target.id, own.filter(groundUnit).map(e => e.id));
  // Gatherers on an HQ / Refinery, Marauders on a Control Center / Purification Plant (0x456a10).
  const depotOf = { 1: [12, 15], 31: [36, 39] },
    haulers = own.filter(e => depotOf[e.type]?.includes(target.type));
  if (haulers.length)
    return sim.returnOre(haulers.map(e => e.id), sim.player, target.id);
  if (target.type === 45 && own.some(e => sim.type(e).faction === 1 && sim.type(e).kind === 0))
    return sim.sendToFacility(own.map(e => e.id), target.id, 'repairUnit');
  return null;
}
