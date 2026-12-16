import type { Placement } from './rules';

/**
 * The permit cheat sheet, built into the app (from Permit_Automation_Cheat_Sheet.xlsx, Nov 2026, with
 * Callan's changes of 16 Dec 2026).
 * A permit is required when the work area is within the distance (horizontally, inclusive) of an
 * asset of the owner that the rule applies to:
 *  - `owner`: "A/B" lists alternative names for one owner; "*" means any owner, including unknown.
 *  - `placement`: underground or overhead assets only (default: both).
 *  - `types`: only these service types (e.g. Elec); a service of unknown type still counts.
 * To change a rule for everyone, edit this list; changes made in the app stay in that browser only.
 */
export const BUILT_IN_RULES: ReadonlyArray<{ owner: string; distance: number; permit: string; placement?: Placement; types?: string[] }> = [
  { owner: 'MTM/Metro Trains Melbourne', distance: 2, permit: 'NAE' },
  { owner: 'VicTrack', distance: 5, permit: 'PTW' },
  // VESI: within 2 m of underground power, or 6.4 m of overhead (Jemena, Zinfra).
  { owner: 'Jemena', distance: 2, permit: 'VESI', placement: 'underground', types: ['Elec'] },
  { owner: 'Jemena', distance: 6.4, permit: 'VESI', placement: 'overhead' },
  { owner: 'Zinfra', distance: 2, permit: 'VESI', placement: 'underground', types: ['Elec'] },
  { owner: 'Zinfra', distance: 6.4, permit: 'VESI', placement: 'overhead' },
  { owner: 'Powercor', distance: 2, permit: 'VESI', placement: 'underground', types: ['Elec'] },
  // Any overhead service, whoever owns it.
  { owner: '*', distance: 6.4, permit: 'WVOP', placement: 'overhead' },
  { owner: 'Melbourne Water', distance: 5, permit: 'PTW' },
  { owner: 'APA', distance: 3, permit: 'ATWP', types: ['Gas'] },
  { owner: 'Mobil', distance: 3, permit: 'TPWA' },
  { owner: 'AusNet Services', distance: 3, permit: 'PTW', types: ['Gas'] },
];

/** Full names of the permits, for tooltips. */
export const PERMIT_NAMES: Readonly<Record<string, string>> = {
  ATWP: 'Authority To Work Permit',
  TPWA: 'Third Party Works Authorisation',
  PTW: 'Permit to Work',
};
