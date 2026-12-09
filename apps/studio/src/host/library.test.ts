import { describe, expect, it } from 'vitest';
import { createStudioHost } from './studio-host';
import { groupLibrary, libraryItems, matchesQuery, type LibraryItem } from './library';

const item = (over: Partial<LibraryItem> = {}): LibraryItem => ({
  kind: 'holodeck.iso.part',
  id: 'tank',
  label: 'Tank',
  category: 'Vessels',
  packageId: 'holodeck.iso',
  packageName: 'Holodeck 2.5D engine',
  ...over,
});

describe('library', () => {
  it('lists the installed palette parts with their package, hiding hideInPalette parts', async () => {
    const host = await createStudioHost();
    const items = libraryItems(host);
    const ids = items.map((i) => i.id);
    expect(ids).toEqual(expect.arrayContaining(['tank', 'valve', 'pipe', 'label', 'area']));
    expect(ids).not.toContain('shaft');
    expect(new Set(items.map((i) => i.packageId))).toEqual(new Set(['holodeck.iso', 'holodeck.cloud', 'holodeck.process', 'holodeck.discrete']));
    expect(items.find((i) => i.id === 'tank')?.packageName).toBe('Holodeck 2.5D engine');
  });

  it('shows the process parts as their own palette group, by catalog family', async () => {
    const host = await createStudioHost();
    const group = groupLibrary(libraryItems(host)).find((g) => g.packageId === 'holodeck.process');
    expect(group?.packageName).toBe('Process parts');
    expect(group?.categories.map((c) => [c.category, c.items.map((i) => i.id)])).toEqual([
      ['Valves', ['valve-ball', 'valve-butterfly', 'valve-control', 'valve-actuated', 'valve-solenoid', 'valve-three-way', 'valve-check', 'valve-relief'].map((s) => `process:${s}`)],
      ['Rotating equipment', ['motor', 'pump-lobe', 'pump-inline', 'pump-dosing', 'blower', 'compressor'].map((s) => `process:${s}`)],
      ['Heat transfer', ['process:heat-exchanger-shell-tube', 'process:boiler', 'process:cooling-tower']],
      ['Separation', ['process:filter', 'process:strainer-y', 'process:cyclone']],
      ['Instruments', ['transmitter', 'gauge-pressure', 'flowmeter-mag', 'level-radar', 'beacon'].map((s) => `process:${s}`)],
      ['Electrical', ['process:cabinet', 'process:vfd', 'process:junction-box']],
    ]);
    expect(groupLibrary(libraryItems(host), 'control valve').flatMap((g) => g.categories.flatMap((c) => c.items.map((i) => i.id)))).toEqual([
      'process:valve-control',
      'process:valve-three-way', // "Three-way control valve" in its hint
    ]);
  });

  describe('matchesQuery', () => {
    it('matches everything for an empty or blank query', () => {
      expect(matchesQuery(item(), '')).toBe(true);
      expect(matchesQuery(item(), '   ')).toBe(true);
    });
    it('is case-insensitive over label, id, category, hint and package', () => {
      expect(matchesQuery(item(), 'TANK')).toBe(true);
      expect(matchesQuery(item(), 'vessel')).toBe(true);
      expect(matchesQuery(item({ hint: 'stainless' }), 'stain')).toBe(true);
      expect(matchesQuery(item(), '2.5d')).toBe(true);
      expect(matchesQuery(item({ id: 'brewery:fermenter', label: 'FV' }), 'ferm')).toBe(true);
    });
    it('needs every term', () => {
      expect(matchesQuery(item(), 'tank vessels')).toBe(true);
      expect(matchesQuery(item(), 'tank pipe')).toBe(false);
    });
  });

  it('groups by package then category in first-seen order, dropping empty groups', () => {
    const items = [
      item({ id: 'tank' }),
      item({ id: 'valve', label: 'Valve', category: 'Piping' }),
      item({ id: 'mixer', label: 'Mixer' }),
      item({ id: 'srv', label: 'Server', category: 'Compute', packageId: 'acme', packageName: 'Acme' }),
    ];
    const groups = groupLibrary(items);
    expect(groups.map((g) => g.packageId)).toEqual(['holodeck.iso', 'acme']);
    expect(groups[0]?.categories.map((c) => [c.category, c.items.map((i) => i.id)])).toEqual([
      ['Vessels', ['tank', 'mixer']],
      ['Piping', ['valve']],
    ]);
    expect(groupLibrary(items, 'server').map((g) => g.packageId)).toEqual(['acme']);
    expect(groupLibrary(items, 'nothing matches')).toEqual([]);
  });
});
