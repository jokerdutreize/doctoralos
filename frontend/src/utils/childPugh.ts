/** Badge for a recorded Child-Pugh class. Imported values other than A/B/C
 *  (e.g. a score stored in the class column) are shown as invalid, never coloured as a class. */
export function childPughBadge(cat: string | null | undefined) {
  if (cat === 'A') return { valid: true, text: 'A', bg: '#E8F5E9', color: '#2E7D32' }
  if (cat === 'B') return { valid: true, text: 'B', bg: '#FFF3E0', color: '#E65100' }
  if (cat === 'C') return { valid: true, text: 'C', bg: '#FFEBEE', color: '#C62828' }
  return { valid: false, text: `invalid “${cat}”`, bg: '#ECEFF1', color: '#455A64' }
}
