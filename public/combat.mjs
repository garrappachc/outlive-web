// Recovered Outlive.exe 0x40d000 weapon-enable dispatch and INFOTIPO masks.
// Campaign restrictions, research effects and temporary tower states remain open.
export const SECONDARY_RESEARCH = Object.freeze({ 9: 41, 28: 114, 33: 116 });
export const TARGET = Object.freeze({ ground: 1, air: 2, building: 4 });
export function weaponEnabled(type, weapon, research = []) {
  if (!weapon.damage || !weapon.targetMask || !weapon.delayTicks) return false;
  if (weapon.slot === 0) return true;
  if (type.id === 10) return true; // Fighter has both weapons without research.
  const required = SECONDARY_RESEARCH[type.id];
  return required !== undefined && research.includes(required);
}
export function targetDescription(mask) {
  return (
    [
      [1, 'ground units'],
      [2, 'aircraft'],
      [4, 'buildings'],
    ]
      .filter(([bit]) => mask & bit)
      .map(([, name]) => name)
      .join(', ') || 'none'
  );
}
