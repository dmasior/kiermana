export type CurrencyCode = 'USD' | 'PLN' | 'EUR' | 'GBP' | string;

export type CashOperationKind =
  | 'buy'
  | 'sell'
  | 'deposit'
  | 'withdrawal'
  | 'dividend'
  | 'interest'
  | 'tax'
  | 'fee'
  | 'other';

export interface CashOperation {
  id: string;
  rawType: string;
  kind: CashOperationKind;
  instrument: string;
  ticker: string;
  category: string;
  time: Date;
  dateKey: string; // YYYY-MM-DD (UTC)
  amount: number; // signed in account currency
  comment: string;
  product: string;
  positionId: string;
  // Parsed trade details when kind is 'buy' or 'sell'
  parsedVolume?: number;
  parsedPrice?: number;
  // Parsed FX conversion rate from Transfer comment if present
  transferExchangeRate?: number;
}

export interface TradeExecution {
  id: string;
  positionId: string;
  side: 'BUY' | 'SELL';
  ticker: string;
  instrument: string;
  category: string;
  time: Date;
  dateKey: string;
  volume: number;
  price: number; // in account currency
  amount: number; // signed cash flow
  value: number; // positive gross value in account currency
  comment: string;
}

export interface OpenPositionLot {
  positionId: string;
  product: string;
  ticker: string;
  instrument: string;
  category: string;
  type: 'BUY' | 'SELL';
  volume: number;
  value: number;
  currentPrice: number;
  openPrice: number;
  openTime: Date;
  dateKey: string;
  netProfitPct: number;
  netProfit: number;
  grossProfit: number;
  commission: number;
  swap: number;
  rollover: number;
}

export interface OpenInstrumentSummary {
  ticker: string;
  instrument: string;
  category: string;
  volume: number;
  value: number;
  currentPrice: number;
  avgOpenPrice: number;
  netProfitPct: number;
  netProfit: number;
  grossProfit: number;
}

export interface ClosedPosition {
  positionId: string;
  instrument: string;
  ticker: string;
  category: string;
  type: 'BUY' | 'SELL';
  volume: number;
  openPrice: number;
  openTime: Date;
  closePrice: number;
  closeTime: Date;
  profitLoss: number;
  grossProfit: number;
  purchaseValue: number;
  saleValue: number;
  commission: number;
  swap: number;
  rollover: number;
  comment: string;
}

export interface ParsedXtbReport {
  fileName: string;
  accountNumber: string;
  accountCurrency: CurrencyCode;
  dateFrom: Date | null;
  dateTo: Date | null;
  reportGeneratedAt: Date;
  reportedOpenValue: number;
  reportedOpenProfit: number;
  cashOperations: CashOperation[];
  trades: TradeExecution[];
  openSummaries: OpenInstrumentSummary[];
  openLots: OpenPositionLot[];
  closedPositions: ClosedPosition[];
  tickers: string[];
  instrumentNames: Record<string, string>;
  instrumentCategories: Record<string, string>;
  reportPrices: Record<string, number>;
}

export interface DailyPricePoint {
  date: string; // YYYY-MM-DD
  open?: number;
  high?: number;
  low?: number;
  close: number;
  volume?: number;
}

export interface MarketPriceSeries {
  xtbTicker: string;
  yahooSymbol: string;
  currency: string;
  source: 'yahoo' | 'xlsx-fallback';
  points: DailyPricePoint[];
  error?: string;
}

export type FxMode = 'historical' | 'spot' | 'manual';

export interface FxRateData {
  baseCurrency: CurrencyCode;
  quoteCurrency: 'PLN';
  spotRate: number;
  spotDate: string;
  dailyRates: Record<string, number>; // YYYY-MM-DD -> PLN per 1 unit of baseCurrency
  source: 'nbp' | 'fallback';
  error?: string;
}

export interface AssetDayPoint {
  date: string;
  priceAccount: number;
  priceDisplay: number;
  avgCostAccount: number | null;
  avgCostDisplay: number | null;
  volume: number;
  costBasisAccount: number;
  costBasisDisplay: number;
  marketValueAccount: number;
  marketValueDisplay: number;
  unrealizedPnlAccount: number;
  unrealizedPnlDisplay: number;
  unrealizedPnlPct: number;
  fxRate: number;
  isInterpolated: boolean;
}

export interface TradeDayMarker {
  date: string;
  side: 'BUY' | 'SELL';
  ticker: string;
  totalVolume: number;
  weightedPriceAccount: number;
  weightedPriceDisplay: number;
  totalValueAccount: number;
  totalValueDisplay: number;
  fxRate: number;
  // Performance of this purchase day's lot vs latest price
  currentValueAccount: number;
  currentValueDisplay: number;
  pnlAccount: number;
  pnlDisplay: number;
  pnlPct: number;
  trades: TradeExecution[];
}

export interface AssetTimeline {
  ticker: string;
  instrument: string;
  category: string;
  priceSource: 'yahoo' | 'xlsx-fallback';
  yahooSymbol?: string;
  latestPriceAccount: number;
  latestPriceDisplay: number;
  latestDate: string;
  currentVolume: number;
  avgCostAccount: number;
  avgCostDisplay: number;
  costBasisAccount: number;
  costBasisDisplay: number;
  marketValueAccount: number;
  marketValueDisplay: number;
  unrealizedPnlAccount: number;
  unrealizedPnlDisplay: number;
  unrealizedPnlPct: number;
  realizedPnlAccount: number;
  points: AssetDayPoint[];
  buyMarkers: TradeDayMarker[];
  sellMarkers: TradeDayMarker[];
}

export interface PortfolioDayPoint {
  date: string;
  investedCapitalAccount: number;
  investedCapitalDisplay: number;
  costBasisAccount: number;
  costBasisDisplay: number;
  holdingsValueAccount: number;
  holdingsValueDisplay: number;
  cashBalanceAccount: number;
  cashBalanceDisplay: number;
  totalValueAccount: number;
  totalValueDisplay: number;
  totalPnlAccount: number;
  totalPnlDisplay: number;
  totalPnlPct: number;
  fxRate: number;
}

export interface PortfolioAnalytics {
  displayCurrency: CurrencyCode;
  accountCurrency: CurrencyCode;
  fxMode: FxMode;
  effectiveSpotFx: number;
  totalValueDisplay: number;
  holdingsValueDisplay: number;
  cashBalanceDisplay: number;
  netDepositsDisplay: number;
  costBasisDisplay: number;
  unrealizedPnlDisplay: number;
  unrealizedPnlPct: number;
  realizedPnlDisplay: number;
  dividendsDisplay: number;
  interestNetDisplay: number;
  feesDisplay: number;
  totalPnlDisplay: number;
  totalPnlPct: number;
  // Decomposition when viewing foreign currency account in PLN with historical FX
  fxAttribution?: {
    assetReturnDisplay: number;
    fxReturnDisplay: number;
    avgDepositFxRate: number;
    currentFxRate: number;
    fxChangePct: number;
  };
  portfolioTimeline: PortfolioDayPoint[];
  assets: Record<string, AssetTimeline>;
}
