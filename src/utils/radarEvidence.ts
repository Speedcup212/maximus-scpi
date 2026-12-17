import { surveillanceGatePass, toSurveillanceNumber, type SurveillanceDashboardRow } from './surveillanceSignals';

export type DebtDocument = {
  scpi_slug: string; source_period: string; source_url: string | null;
  qa_status: string | null; source_confidence: number | string | null;
  endettement: number | string | null;
};
export type DebtProof = {
  scpi_slug: string; source_period: string; verification_status: string;
  source_url: string | null; value_numeric: number | string | null;
};

const quarter = (p?: string | null) => !!p && /^20\d\d-T[1-4]$/.test(p);
const link = (url?: string | null): url is string => !!url && /^https:\/\/[^/\s]+\//.test(url);
const reviewed = new Set(['manual_verified', 'manual_verified_crash_test', 'manual_verified_official',
  'manual_verified_official_existing_sha_core', 'auto_verified_dual_pdf_evidence']);

// Historical context only. Never copy a past observation into the current row or its signals.
export function debtEvidence(row: SurveillanceDashboardRow, documents: DebtDocument[], proofs: DebtProof[]) {
  const period = row.endettement_period;
  const last = row.latest_period;
  if (!surveillanceGatePass(row.data_gate) || !quarter(last) || !last || row.endettement != null) return {};
  const matches = proofs.filter(p => p.scpi_slug === row.scpi_slug);
  const current = matches.filter(p => p.source_period === last);
  const unpublished = current.length === 1 && current[0].verification_status === 'manual_verified_official_not_reported'
    && current[0].value_numeric === null && link(current[0].source_url) ? current[0].source_url : undefined;
  if (!surveillanceGatePass(row.debt_gate) || !quarter(period) || !period || period >= last) return { unpublished };
  const value = toSurveillanceNumber(row.endettement_known);
  const history = documents.filter(d => d.scpi_slug === row.scpi_slug && d.source_period === period);
  const doc = history[0];
  const checks = matches.filter(p => p.source_period === period);
  if (documents.some(d => d.scpi_slug === row.scpi_slug && d.source_period === last && d.endettement != null) ||
      history.length !== 1 || !link(doc.source_url) || (toSurveillanceNumber(doc.source_confidence) ?? 0) < .95 ||
      value === null || value < 0 || value > 100 || value !== toSurveillanceNumber(doc.endettement) ||
      checks.some(p => toSurveillanceNumber(p.value_numeric) !== value) ||
      !(reviewed.has(doc.qa_status ?? '') || (doc.qa_status === 'auto_verified' && checks.some(p =>
        p.verification_status === 'auto_verified_with_evidence' && link(p.source_url))))) return { unpublished };
  return { unpublished, historical: { period, value, url: doc.source_url } };
}
export type DebtEvidence = ReturnType<typeof debtEvidence>;
