const XTB_TO_YAHOO_SUFFIX: Record<string, string> = {
  UK: '.L',
  DE: '.DE',
  PL: '.WA',
  US: '',
  FR: '.PA',
  NL: '.AS',
  CH: '.SW',
  IT: '.MI',
  ES: '.MC',
  SE: '.ST',
  DK: '.CO',
  NO: '.OL',
  FI: '.HE',
  BE: '.BR',
  PT: '.LS',
  CZ: '.PR',
  AT: '.VI',
  CA: '.TO',
  AU: '.AX',
  HK: '.HK',
  HU: '.BD',
};

const EXPLICIT_OVERRIDES: Record<string, string> = {
  // Known XTB quirks where symbol base differs slightly
  'BRK.B.US': 'BRK-B',
  'BF.B.US': 'BF-B',
};

/**
 * Converts an XTB ticker (e.g. "CNDX.UK", "VWCE.DE", "AAPL.US", "CDR.PL")
 * into its corresponding Yahoo Finance symbol ("CNDX.L", "VWCE.DE", "AAPL", "CDR.WA").
 */
export function mapXtbTickerToYahoo(xtbTicker: string): string {
  const clean = xtbTicker.trim().toUpperCase();
  if (!clean) return clean;
  if (EXPLICIT_OVERRIDES[clean]) return EXPLICIT_OVERRIDES[clean];

  const lastDot = clean.lastIndexOf('.');
  if (lastDot === -1) return clean;

  const base = clean.slice(0, lastDot);
  const suffix = clean.slice(lastDot + 1);

  if (suffix in XTB_TO_YAHOO_SUFFIX) {
    const mappedSuffix = XTB_TO_YAHOO_SUFFIX[suffix];
    // For US stocks with dots in class share (e.g. BRK.B), Yahoo uses dash
    const normalizedBase = suffix === 'US' ? base.replace(/\./g, '-') : base;
    return `${normalizedBase}${mappedSuffix}`;
  }

  return clean;
}
