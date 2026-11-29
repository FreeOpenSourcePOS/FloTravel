import { indiaTax } from './india.mjs';

export const taxModules = Object.freeze({ IN: indiaTax });

export function evaluateTax(jurisdiction, transaction) {
  if (!Object.hasOwn(taxModules, jurisdiction)) return { canIssue: false, warning: 'This tax jurisdiction is not available.' };
  return taxModules[jurisdiction].evaluate(transaction);
}
