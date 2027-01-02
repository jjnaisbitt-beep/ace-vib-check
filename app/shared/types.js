/* Machine types for the tool pages: one list, so a machine added in the app with a new type reads right in every tool.
 * AceTypes.label('chiller') -> 'Chiller'. AceTypes.options(cur) -> <option> list that always holds the machine's own type.
 * spots: starting vibration spots. still: nothing on it turns, so vibration and running cost don't apply. */
(function (root) {
  'use strict';
  const LIST = [
    { k: 'motor', label: 'Motor', spots: ['Motor'] },
    { k: 'cc_pump', label: 'Close-coupled pump', spots: ['Motor', 'Pump end'] },
    { k: 'frame_pump', label: 'Frame-mounted pump', spots: ['Motor', 'Pump'] },
    { k: 'vert_pump', label: 'Vertical pump motor', spots: ['Motor top', 'Motor bottom'] },
    { k: 'dd_fan', label: 'Direct-drive fan', spots: ['Motor', 'Fan end'] },
    { k: 'belt_fan', label: 'Belt-driven fan or blower', spots: ['Motor', 'Fan bearing'] },
    { k: 'gear', label: 'Gearbox drive', spots: ['Motor', 'Gearbox'] },
    { k: 'comp', label: 'Air compressor', spots: ['Motor', 'Compressor'] },
    { k: 'nh3', label: 'Ammonia compressor', spots: ['Motor', 'Compressor'] },
    { k: 'conveyor', label: 'Conveyor', spots: ['Motor', 'Gearbox'] },
    { k: 'chiller', label: 'Chiller', spots: ['Motor', 'Compressor'] },
    { k: 'tower', label: 'Cooling tower', spots: ['Motor', 'Fan bearing'] },
    { k: 'boiler', label: 'Boiler', spots: ['Burner fan motor'] },
    { k: 'hvac', label: 'HVAC unit', spots: ['Fan motor', 'Fan bearing'] },
    { k: 'dust', label: 'Dust collector', spots: ['Fan motor', 'Fan bearing'] },
    { k: 'gen', label: 'Generator', spots: ['Engine', 'Generator end'] },
    { k: 'hoist', label: 'Hoist or crane', spots: ['Motor', 'Gearbox'] },
    { k: 'vfd', label: 'Drive (VFD)', still: true },
    { k: 'panel', label: 'Electrical panel', still: true },
    { k: 'lift', label: 'Forklift or lift', still: true },
    { k: 'dock', label: 'Dock door or leveler', still: true },
    { k: 'tank', label: 'Tank', still: true },
    { k: 'valve', label: 'Valve', still: true },
    { k: 'other', label: 'Other', spots: ['Main spot'] }];
  const by = Object.fromEntries(LIST.map(t => [t.k, t]));
  const has = k => Object.prototype.hasOwnProperty.call(by, k);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // Unknown types (older files, a newer version) read as their own words: 'heat_exchanger' -> 'Heat exchanger'.
  const label = k => has(k) ? by[k].label : k ? String(k).replace(/_/g, ' ').replace(/^./, c => c.toUpperCase()) : 'Machine';
  root.AceTypes = { LIST, label,
    spots: k => (has(k) && by[k].spots) || ['Motor'],
    still: k => has(k) && !!by[k].still,
    options: cur => { cur = cur || 'motor'; return LIST.map(t => `<option value="${t.k}"${t.k === cur ? ' selected' : ''}>${esc(t.label)}</option>`).join('') + (has(cur) ? '' : `<option value="${esc(cur)}" selected>${esc(label(cur))}</option>`); } };
})(typeof self !== 'undefined' ? self : this);
