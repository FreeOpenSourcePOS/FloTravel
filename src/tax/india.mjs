const version = 'IN-2026.11-preview.1';

export const indiaTax = {
  label: 'India',
  currency: 'INR',
  timeZone: 'Asia/Kolkata',
  registrationLabel: 'GSTIN',
  preview: {
    title: 'GST estimate',
    treatmentLabel: 'Confirmed place-of-supply treatment',
    treatments: [
      ['state', 'Intra-state · CGST + SGST'],
      ['union-territory', 'Intra-territory · CGST + UTGST'],
      ['interstate', 'Inter-state · IGST'],
    ],
    reimbursementLabel: 'I’ve verified that any reimbursement meets the Rule 33 conditions.',
  },
  period(date) {
    const year = Number(date.slice(0, 4)) - (Number(date.slice(5, 7)) < 4 ? 1 : 0);
    return String(year).slice(-2) + String(year + 1).slice(-2);
  },
  validRegistration(value) {
    return !value || /^\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/.test(value);
  },
  evaluate({ registration, market, service, fare, fee, supplierRef, supplierCost, options = {} }) {
    const subtotal = fare + fee;
    const document = registration ? 'GST estimate' : 'Commercial invoice';
    const base = { version, document, subtotal, components: [], total: subtotal, canIssue: false };

    if (market !== 'Domestic' || service === 'Tour package') {
      return { ...base, warning: 'Package and international billing are outside this release.' };
    }
    if (!registration) return { ...base, canIssue: true };

    if (!['interstate', 'state', 'union-territory'].includes(options?.supply)) {
      return { ...base, warning: 'Select the confirmed place-of-supply treatment to estimate GST.' };
    }
    if (fare && (options?.reimbursementConfirmed !== true || !supplierRef || supplierCost !== fare || !fee)) {
      return { ...base, warning: 'For this estimate, enter the matching supplier reference and actual cost, a separate fee, and confirm Rule 33 eligibility.' };
    }
    const rates = options?.supply === 'interstate'
      ? [['IGST', 18]]
      : [['CGST', 9], [options?.supply === 'state' ? 'SGST' : 'UTGST', 9]];
    const components = rates.map(([code, rate]) => ({
      code, rate, basis: fee, amount: Math.round(fee * rate / 100),
    }));
    return {
      ...base, components, total: subtotal + components.reduce((sum, item) => sum + item.amount, 0),
      warning: 'Estimate only. GST invoice issuance and filing exports are not available in this release.',
    };
  },
};
