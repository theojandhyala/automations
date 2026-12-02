import type { CreativePlaybook, HookVisualTemplate } from './creative-playbooks';

export const DEADSET_NATIVE_TEMPLATE = 'deadset-candid-person-v3';
/** Source search is only a shortlist; final pixels still need independent review. */
export function selectHookTemplate(playbook: CreativePlaybook, artifactId: string): HookVisualTemplate | undefined {
  if (playbook.appSlug !== 'deadset' || !playbook.hookVisualTemplate) return playbook.hookVisualTemplate;
  const index = [...artifactId].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 3;
  const base = playbook.hookVisualTemplate;
  const candidates = [
    { searchQuery: 'person lifting weights candid gym phone photo vertical', groups: [['person', 'man', 'woman', 'people'], ['gym', 'fitness', 'workout'], ['lifting', 'weights', 'barbell', 'dumbbell']],
      direction: 'A real person mid-set in an ordinary gym, photographed candidly on a phone. The lifter and training moment must be clear at phone size; show real equipment and imperfect everyday gym light. Reject empty rooms, roads, campaign lighting and model poses.' },
    { searchQuery: 'candid gym mirror selfie workout phone vertical', groups: [['person', 'man', 'woman', 'people'], ['gym', 'fitness', 'workout'], ['selfie', 'mirror', 'phone']],
      direction: 'A genuine ordinary gym mirror selfie with a visible person and natural phone framing. The gym context must be obvious; reject equipment-only filler, empty spaces and polished campaign poses.' },
    { searchQuery: 'person resting between sets gym candid vertical', groups: [['person', 'man', 'woman', 'people'], ['gym', 'fitness', 'workout'], ['between sets', 'resting', 'bench', 'weights']],
      direction: 'A close candid person between sets in a real gym: seated by a bench, checking a phone or catching breath. The person is the subject and the gym equipment proves context. Reject roads, empty gym floors and lifestyle scenery.' },
  ];
  const selected = candidates[index]!;
  return { ...base, id: DEADSET_NATIVE_TEMPLATE, searchQuery: selected.searchQuery,
    requiredAltTermGroups: selected.groups,
    direction: selected.direction, gateLabel: 'candid person-led opener',
  };
}
