import { MARKET } from '../sim/market.mjs';
import { pruneSelection } from './visibility.mjs';

export function commandPanelUnavailable(sim, selected) {
  // 0x43a0d0 selects an empty page 0 and clears the pending HOT.
  if (sim.players[sim.player]?.ordersLocked || !selected.length) return true;
  if (selected.length !== 1) return false;
  const e = sim.entity(selected[0]);
  if (!e || e.owner !== sim.player || sim.isConstructionSite(e) || e.demolishing) return true;
  if (sim.type(e).kind === 1 && sim.locked(e)) return true;
  if (e.type !== MARKET) return false;

  // 0x48a030 checks the Market's actual power share, before the efficiency floor.
  const grid = sim.grids(), id = grid.of[e.id], demand = grid.demand[id];
  if (!id || !demand) return true;
  return Math.trunc(Math.imul(grid.dem[e.id], grid.supply[id]) / demand) === 0;
}

export function refreshCommandPanel(state) {
  const { sim, selected } = state;
  state.selected = pruneSelection(sim, selected);
  if (!state.action && !state.placement && !state.hudMenu) return false;

  const sole = state.selected.length === 1 ? sim.entity(state.selected[0]) : null;
  // 0x44d1d0 drops a sole selection's command on removal. Removing a group member
  // leaves the command armed if the remaining selection can keep its targeting page.
  const removed = selected.length === 1 && selected[0] !== state.selected[0];
  // 0x43a1a4 makes a lab show a research page. 0x43a23c / 0x43a264 switch an
  // Intelligence Center to the mission, training or stolen-research page.
  const targeting = state.action || state.placement;
  const forcedPage = targeting && sole && (
    [19, 44].includes(sole.type) ||
    ([21, 46].includes(sole.type) && (sole.spy || sole.training !== undefined || sole.stolen))
  );
  const otherConsole = state.hudMode && state.hudMode !== 'info';
  if (!removed && !state.exploring && !otherConsole && !forcedPage &&
      !commandPanelUnavailable(sim, state.selected)) return false;

  state.action = state.actionHot = state.placement = state.hudMenu = null;
  return true;
}
