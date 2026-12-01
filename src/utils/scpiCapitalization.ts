/** Canonical Scpi capitalization is in euros, not M€ or Md€. */
export function validCapitalizationEuros(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

export function formatScpiCapitalization(value: unknown): string {
  const euros = validCapitalizationEuros(value);
  if (euros === null) return 'n.d.';
  const billions = euros >= 1_000_000_000;
  return (euros / (billions ? 1_000_000_000 : 1_000_000)).toLocaleString('fr-FR', {
    // Round for display only; capitalization in euros remains canonical for scoring.
    maximumFractionDigits: 2,
  }) + (billions ? ' Md€' : ' M€');
}
