import * as XLSX from 'xlsx';
import type {
  CashOperation,
  CashOperationKind,
  ClosedPosition,
  CurrencyCode,
  OpenInstrumentSummary,
  OpenPositionLot,
  ParsedXtbReport,
  TradeExecution,
} from '../types/portfolio';

const EXCEL_EPOCH_MS = Date.UTC(1899, 11, 30, 0, 0, 0);
const MS_PER_DAY = 86_400_000;

export function formatDateKey(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseExcelDate(raw: unknown): Date | null {
  if (raw === null || raw === undefined || raw === '') return null;
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return raw;
  }
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 20000) {
    return new Date(Math.round(EXCEL_EPOCH_MS + raw * MS_PER_DAY));
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    // Try numeric string (Excel serial after 1954 to avoid mistaking plain years like "2026")
    const asNum = Number(trimmed);
    if (Number.isFinite(asNum)) {
      if (asNum > 20000 && asNum < 100000) {
        return new Date(Math.round(EXCEL_EPOCH_MS + asNum * MS_PER_DAY));
      }
      return null;
    }
    // DD.MM.YYYY HH:mm:ss
    const plMatch = trimmed.match(
      /^(\d{2})\.(\d{2})\.(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?$/
    );
    if (plMatch) {
      const [, dd, mm, yyyy, hh = '0', mi = '0', ss = '0'] = plMatch;
      return new Date(
        Date.UTC(
          Number(yyyy),
          Number(mm) - 1,
          Number(dd),
          Number(hh),
          Number(mi),
          Number(ss)
        )
      );
    }
    // ISO-ish YYYY-MM-DD HH:mm:ss -> treat as UTC
    const isoMatch = trimmed.match(
      /^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2})(?::(\d{2}))?)?/
    );
    if (isoMatch) {
      const [, yyyy, mm, dd, hh = '0', mi = '0', ss = '0'] = isoMatch;
      return new Date(
        Date.UTC(
          Number(yyyy),
          Number(mm) - 1,
          Number(dd),
          Number(hh),
          Number(mi),
          Number(ss)
        )
      );
    }
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return null;
}

function toNumber(raw: unknown, fallback = 0): number {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : fallback;
  if (typeof raw === 'string') {
    const cleaned = raw.replace(/\s+/g, '').replace(',', '.');
    if (!cleaned) return fallback;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : fallback;
  }
  return fallback;
}

function toStr(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  return String(raw).trim();
}

function normalizeHeader(h: unknown): string {
  return toStr(h)
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/\((?:utc|usd|pln|eur|gbp)\)/g, '')
    .trim();
}

function findSheet(
  wb: XLSX.WorkBook,
  candidates: string[]
): XLSX.WorkSheet | null {
  for (const name of wb.SheetNames) {
    const lower = name.toLowerCase();
    if (candidates.some((c) => lower.includes(c))) {
      return wb.Sheets[name];
    }
  }
  return null;
}

function sheetToMatrix(sheet: XLSX.WorkSheet | null): unknown[][] {
  if (!sheet) return [];
  return XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    raw: true,
    defval: '',
  });
}

function findHeaderRowIndex(
  matrix: unknown[][],
  requiredColumns: string[]
): number {
  for (let i = 0; i < Math.min(matrix.length, 30); i++) {
    const row = matrix[i] || [];
    const normalized = row.map(normalizeHeader);
    const hasAll = requiredColumns.every((req) =>
      normalized.some((cell) => cell === req || cell.includes(req))
    );
    if (hasAll) return i;
  }
  return -1;
}

function buildColumnMap(headerRow: unknown[]): Record<string, number> {
  const map: Record<string, number> = {};
  headerRow.forEach((cell, idx) => {
    const key = normalizeHeader(cell);
    if (key && !(key in map)) {
      map[key] = idx;
    }
  });
  return map;
}

function getCol(
  row: unknown[],
  colMap: Record<string, number>,
  aliases: string[]
): unknown {
  for (const alias of aliases) {
    const exact = colMap[alias];
    if (exact !== undefined) return row[exact];
  }
  for (const alias of aliases) {
    const wantsPercent = alias.includes('%');
    const foundKey = Object.keys(colMap).find(
      (k) => k.includes(alias) && k.includes('%') === wantsPercent
    );
    if (foundKey !== undefined) return row[colMap[foundKey]];
  }
  return '';
}

function classifyCashOperation(rawType: string, amount: number): CashOperationKind {
  const t = rawType.toLowerCase().trim();
  if (
    t.includes('stock purchase') ||
    t.includes('etf purchase') ||
    t.includes('zakup akcji') ||
    t.includes('zakup')
  ) {
    return 'buy';
  }
  if (
    t.includes('stock sale') ||
    t.includes('etf sale') ||
    t.includes('sprzedaż akcji') ||
    t.includes('sprzedaż')
  ) {
    return 'sell';
  }
  if (t.includes('deposit') || t.includes('wpłata')) {
    return 'deposit';
  }
  if (t.includes('withdrawal') || t.includes('wypłata')) {
    return 'withdrawal';
  }
  if (t.includes('transfer') || t.includes('przelew')) {
    return amount >= 0 ? 'deposit' : 'withdrawal';
  }
  if (t.includes('dividen') || t.includes('dywidend')) {
    return 'dividend';
  }
  if (t.includes('tax') || t.includes('podatek')) {
    return 'tax';
  }
  if (t.includes('interest') || t.includes('odsetk')) {
    return 'interest';
  }
  if (
    t.includes('fee') ||
    t.includes('commission') ||
    t.includes('prowizj') ||
    t.includes('swap')
  ) {
    return 'fee';
  }
  return 'other';
}

/**
 * Parses XTB trade comment such as:
 * - "OPEN BUY CNDX.UK 0.0311 @ 1534.40"
 * - "OPEN BUY CNDX.UK 1/1.5576 @ 1534.20"
 * - "OPEN BUY 0.047 @ 1662.80"
 * - "OPEN BUY 2/2.3488 @ 1662.60"
 * - "CLOSE BUY CNDX.UK 1.5 @ 1600.00"
 */
export function parseTradeComment(comment: string): {
  volume?: number;
  price?: number;
  tickerFromComment?: string;
} {
  const match = comment.match(
    /(?:OPEN|CLOSE)\s+(?:BUY|SELL)\s+(?:([A-Z0-9][A-Z0-9._-]*)\s+)?(\d+(?:[.,]\d+)?)(?:\/\d+(?:[.,]\d+)?)?\s*@\s*(\d+(?:[.,]\d+)?)/i
  );
  if (!match) return {};
  const tickerFromComment = match[1]?.toUpperCase();
  const volume = Number(match[2].replace(',', '.'));
  const price = Number(match[3].replace(',', '.'));
  return {
    tickerFromComment:
      tickerFromComment && /[A-Z]/.test(tickerFromComment)
        ? tickerFromComment
        : undefined,
    volume: Number.isFinite(volume) ? volume : undefined,
    price: Number.isFinite(price) ? price : undefined,
  };
}

function parseTransferFxRate(comment: string): number | undefined {
  const m = comment.match(/Exchange\s+rate\s*:\s*(\d+(?:\.\d+)?)/i);
  if (!m) return undefined;
  const val = Number(m[1]);
  return Number.isFinite(val) && val > 0 ? val : undefined;
}

function detectCurrencyFromFileName(fileName: string): CurrencyCode | null {
  const m = fileName.match(/^([A-Z]{3})[_-]/);
  return m ? m[1] : null;
}

export function parseXtbWorkbook(
  workbook: XLSX.WorkBook,
  fileName = 'report.xlsx'
): ParsedXtbReport {
  const openSheet = findSheet(workbook, ['open position', 'otwarte']);
  const cashSheet = findSheet(workbook, ['cash operation', 'operacje']);
  const closedSheet = findSheet(workbook, ['closed position', 'zamknięte']);

  if (!openSheet && !cashSheet && !closedSheet) {
    throw new Error(
      'Nie rozpoznano struktury raportu XTB. Oczekiwano arkuszy: Open Positions, Cash Operations lub Closed Positions.'
    );
  }

  const openMatrix = sheetToMatrix(openSheet);
  const cashMatrix = sheetToMatrix(cashSheet);
  const closedMatrix = sheetToMatrix(closedSheet);

  // Extract metadata (account number, dates, currency, summary)
  let accountNumber = '';
  let dateFrom: Date | null = null;
  let dateTo: Date | null = null;
  let reportGeneratedAt: Date | null = null;
  let accountCurrency: CurrencyCode = detectCurrencyFromFileName(fileName) || 'USD';
  let reportedOpenValue = 0;
  let reportedOpenProfit = 0;

  for (const matrix of [openMatrix, cashMatrix, closedMatrix]) {
    for (let i = 0; i < Math.min(matrix.length, 10); i++) {
      const row = matrix[i] || [];
      const k = normalizeHeader(row[0]);
      if (!accountNumber && (k.includes('account') || k.includes('konto'))) {
        accountNumber = toStr(row[1]);
      }
      if (!dateFrom && k.includes('date from')) {
        dateFrom = parseExcelDate(row[1]);
      }
      if (!dateTo && k.includes('date to')) {
        dateTo = parseExcelDate(row[1]);
      }
      if (!reportGeneratedAt && k.includes('data as of')) {
        reportGeneratedAt = parseExcelDate(row[1]);
      }
    }
  }

  // Parse Open Positions summary metrics (rows 4-7 in XTB format)
  const metricHeaderIdx = findHeaderRowIndex(openMatrix, ['metric', 'amount']);
  if (metricHeaderIdx >= 0) {
    const mCols = buildColumnMap(openMatrix[metricHeaderIdx]);
    for (let i = metricHeaderIdx + 1; i < Math.min(openMatrix.length, metricHeaderIdx + 6); i++) {
      const row = openMatrix[i] || [];
      const metric = normalizeHeader(getCol(row, mCols, ['metric']));
      if (!metric) break;
      const amt = toNumber(getCol(row, mCols, ['amount']));
      const cur = toStr(getCol(row, mCols, ['currency'])).toUpperCase();
      if (cur && /^[A-Z]{3}$/.test(cur)) {
        accountCurrency = cur;
      }
      if (metric.includes('open position value')) {
        reportedOpenValue = amt;
      } else if (metric.includes('open position profit')) {
        reportedOpenProfit = amt;
      }
    }
  }

  // Parse Open Positions table
  const openSummaries: OpenInstrumentSummary[] = [];
  const openLots: OpenPositionLot[] = [];
  const instrumentNames: Record<string, string> = {};
  const instrumentCategories: Record<string, string> = {};
  const reportPrices: Record<string, number> = {};

  const openHeaderIdx = findHeaderRowIndex(openMatrix, ['ticker', 'volume']);
  if (openHeaderIdx >= 0) {
    const cols = buildColumnMap(openMatrix[openHeaderIdx]);
    for (let i = openHeaderIdx + 1; i < openMatrix.length; i++) {
      const row = openMatrix[i] || [];
      const ticker = toStr(getCol(row, cols, ['ticker', 'symbol'])).toUpperCase();
      if (!ticker) continue;
      const posOrInstrument = toStr(
        getCol(row, cols, ['instrument/position', 'instrument', 'position'])
      );
      const typeRaw = toStr(getCol(row, cols, ['type', 'typ'])).toUpperCase();
      const category = toStr(getCol(row, cols, ['category', 'kategoria']));
      const product = toStr(getCol(row, cols, ['product']));
      const volume = toNumber(getCol(row, cols, ['volume', 'wolumen']));
      const value = toNumber(getCol(row, cols, ['value', 'wartość']));
      const currentPrice = toNumber(getCol(row, cols, ['current price', 'market price']));
      const openPrice = toNumber(getCol(row, cols, ['open price', 'cena otwarcia']));
      const openTime = parseExcelDate(getCol(row, cols, ['open time', 'czas otwarcia']));
      const netProfitPct = toNumber(getCol(row, cols, ['net profit %']));
      const netProfit = toNumber(getCol(row, cols, ['net profit']));
      const grossProfit = toNumber(getCol(row, cols, ['gross profit']));
      const commission = toNumber(getCol(row, cols, ['open commission', 'commission']));
      const swap = toNumber(getCol(row, cols, ['swap']));
      const rollover = toNumber(getCol(row, cols, ['rollover']));

      if (currentPrice > 0) {
        reportPrices[ticker] = currentPrice;
      }

      if (!typeRaw && !openTime) {
        // Summary row per instrument
        if (posOrInstrument) instrumentNames[ticker] = posOrInstrument;
        if (category) instrumentCategories[ticker] = category;
        openSummaries.push({
          ticker,
          instrument: posOrInstrument || ticker,
          category: category || 'ETF',
          volume,
          value,
          currentPrice: currentPrice || (volume > 0 ? value / volume : 0),
          avgOpenPrice: openPrice,
          netProfitPct,
          netProfit,
          grossProfit,
        });
      } else if (openTime) {
        openLots.push({
          positionId: posOrInstrument || String(i),
          product,
          ticker,
          instrument: instrumentNames[ticker] || ticker,
          category: instrumentCategories[ticker] || category || 'ETF',
          type: typeRaw === 'SELL' ? 'SELL' : 'BUY',
          volume,
          value,
          currentPrice,
          openPrice,
          openTime,
          dateKey: formatDateKey(openTime),
          netProfitPct,
          netProfit,
          grossProfit,
          commission,
          swap,
          rollover,
        });
      }
    }
    // Backfill currentPrice and instrument names onto summaries and lots
    for (const s of openSummaries) {
      if (reportPrices[s.ticker]) {
        s.currentPrice = reportPrices[s.ticker];
      }
    }
    for (const lot of openLots) {
      if (instrumentNames[lot.ticker]) lot.instrument = instrumentNames[lot.ticker];
      if (instrumentCategories[lot.ticker]) lot.category = instrumentCategories[lot.ticker];
    }
  }

  // Parse Cash Operations
  const cashOperations: CashOperation[] = [];
  const trades: TradeExecution[] = [];
  const cashHeaderIdx = findHeaderRowIndex(cashMatrix, ['type', 'time', 'amount']);
  if (cashHeaderIdx >= 0) {
    const cols = buildColumnMap(cashMatrix[cashHeaderIdx]);
    for (let i = cashHeaderIdx + 1; i < cashMatrix.length; i++) {
      const row = cashMatrix[i] || [];
      const rawType = toStr(getCol(row, cols, ['type', 'typ']));
      if (!rawType) continue;
      const lowerType = rawType.toLowerCase();
      if (lowerType === 'total' || lowerType === 'suma' || lowerType === 'profit/loss') {
        continue;
      }
      const time = parseExcelDate(getCol(row, cols, ['time', 'czas']));
      if (!time) continue;

      const amount = toNumber(getCol(row, cols, ['amount', 'kwota']));
      const instrument = toStr(getCol(row, cols, ['instrument']));
      let ticker = toStr(getCol(row, cols, ['ticker', 'symbol'])).toUpperCase();
      const category = toStr(getCol(row, cols, ['category', 'kategoria']));
      const id = toStr(getCol(row, cols, ['id'])) || `cash-${i}`;
      const comment = toStr(getCol(row, cols, ['comment', 'komentarz']));
      const product = toStr(getCol(row, cols, ['product']));
      const positionId = toStr(getCol(row, cols, ['position id', 'pozycja']));
      const kind = classifyCashOperation(rawType, amount);

      const parsedComment =
        kind === 'buy' || kind === 'sell' ? parseTradeComment(comment) : {};
      if (!ticker && parsedComment.tickerFromComment) {
        ticker = parsedComment.tickerFromComment;
      }
      if (ticker && instrument && !instrumentNames[ticker]) {
        instrumentNames[ticker] = instrument;
      }
      if (ticker && category && !instrumentCategories[ticker]) {
        instrumentCategories[ticker] = category;
      }

      const op: CashOperation = {
        id,
        rawType,
        kind,
        instrument,
        ticker,
        category,
        time,
        dateKey: formatDateKey(time),
        amount,
        comment,
        product,
        positionId,
        parsedVolume: parsedComment.volume,
        parsedPrice: parsedComment.price,
        transferExchangeRate:
          rawType.toLowerCase().includes('transfer')
            ? parseTransferFxRate(comment)
            : undefined,
      };
      cashOperations.push(op);

      if ((kind === 'buy' || kind === 'sell') && ticker) {
        const value = Math.abs(amount);
        const volume =
          parsedComment.volume ??
          (parsedComment.price && parsedComment.price > 0
            ? value / parsedComment.price
            : 0);
        // Derive execution price in account currency so price * volume === value even on cross-currency trades
        const price =
          volume > 0 && value > 0
            ? value / volume
            : parsedComment.price ?? 0;
        if (volume > 0 && price > 0) {
          trades.push({
            id,
            positionId,
            side: kind === 'buy' ? 'BUY' : 'SELL',
            ticker,
            instrument: instrument || instrumentNames[ticker] || ticker,
            category: category || instrumentCategories[ticker] || 'ETF',
            time,
            dateKey: formatDateKey(time),
            volume,
            price,
            amount,
            value,
            comment,
          });
        }
      }
    }
  }

  // Parse Closed Positions
  const closedPositions: ClosedPosition[] = [];
  const closedHeaderIdx = findHeaderRowIndex(closedMatrix, ['ticker', 'open price', 'close price']);
  if (closedHeaderIdx >= 0) {
    const cols = buildColumnMap(closedMatrix[closedHeaderIdx]);
    for (let i = closedHeaderIdx + 1; i < closedMatrix.length; i++) {
      const row = closedMatrix[i] || [];
      const ticker = toStr(getCol(row, cols, ['ticker', 'symbol'])).toUpperCase();
      if (!ticker) continue;
      const openTime = parseExcelDate(getCol(row, cols, ['open time']));
      const closeTime = parseExcelDate(getCol(row, cols, ['close time']));
      if (!openTime || !closeTime) continue;
      const instrument = toStr(getCol(row, cols, ['instrument'])) || instrumentNames[ticker] || ticker;
      const category = toStr(getCol(row, cols, ['category'])) || instrumentCategories[ticker] || 'ETF';
      if (!instrumentNames[ticker]) instrumentNames[ticker] = instrument;
      if (!instrumentCategories[ticker]) instrumentCategories[ticker] = category;

      closedPositions.push({
        positionId: toStr(getCol(row, cols, ['position id'])) || `closed-${i}`,
        instrument,
        ticker,
        category,
        type: toStr(getCol(row, cols, ['type'])).toUpperCase() === 'SELL' ? 'SELL' : 'BUY',
        volume: toNumber(getCol(row, cols, ['volume'])),
        openPrice: toNumber(getCol(row, cols, ['open price'])),
        openTime,
        closePrice: toNumber(getCol(row, cols, ['close price'])),
        closeTime,
        profitLoss: toNumber(getCol(row, cols, ['profit/loss', 'net profit'])),
        grossProfit: toNumber(getCol(row, cols, ['gross profit'])),
        purchaseValue: toNumber(getCol(row, cols, ['purchase value'])),
        saleValue: toNumber(getCol(row, cols, ['sale value'])),
        commission: toNumber(getCol(row, cols, ['commission'])),
        swap: toNumber(getCol(row, cols, ['swap'])),
        rollover: toNumber(getCol(row, cols, ['rollover'])),
        comment: toStr(getCol(row, cols, ['comment'])),
      });
    }
  }

  // Sort chronologically ascending
  cashOperations.sort((a, b) => a.time.getTime() - b.time.getTime());
  trades.sort((a, b) => a.time.getTime() - b.time.getTime());
  openLots.sort((a, b) => a.openTime.getTime() - b.openTime.getTime());
  closedPositions.sort((a, b) => a.closeTime.getTime() - b.closeTime.getTime());

  // Fallback: if Cash Operations had no trades but Open Positions did, synthesize trades from openLots
  if (trades.length === 0 && openLots.length > 0) {
    for (const lot of openLots) {
      const lotValue = lot.volume * lot.openPrice;
      trades.push({
        id: lot.positionId,
        positionId: lot.positionId,
        side: lot.type,
        ticker: lot.ticker,
        instrument: lot.instrument,
        category: lot.category,
        time: lot.openTime,
        dateKey: lot.dateKey,
        volume: lot.volume,
        price: lot.openPrice,
        amount: lot.type === 'BUY' ? -lotValue : lotValue,
        value: lotValue,
        comment: `Synthesized from Open Position #${lot.positionId}`,
      });
    }
  }

  const tickerSet = new Set<string>();
  trades.forEach((t) => tickerSet.add(t.ticker));
  openSummaries.forEach((s) => tickerSet.add(s.ticker));
  closedPositions.forEach((c) => tickerSet.add(c.ticker));

  const fallbackGeneratedDate =
    reportGeneratedAt ||
    dateTo ||
    (cashOperations.length > 0
      ? cashOperations[cashOperations.length - 1].time
      : new Date());

  return {
    fileName,
    accountNumber,
    accountCurrency,
    dateFrom,
    dateTo,
    reportGeneratedAt: fallbackGeneratedDate,
    reportedOpenValue,
    reportedOpenProfit,
    cashOperations,
    trades,
    openSummaries,
    openLots,
    closedPositions,
    tickers: Array.from(tickerSet).sort(),
    instrumentNames,
    instrumentCategories,
    reportPrices,
  };
}

/**
 * XTB exports XLSX files using a streaming ZIP writer (flag bit 3 / data descriptor),
 * leaving uncompressedSize = 0 in ZIP Local File Headers while storing real sizes in
 * the Central Directory. SheetJS logs `Bad uncompressed size: X != 0` for every entry.
 * Copying sizes from Central Directory into Local File Headers on a cloned buffer
 * eliminates those noisy errors while remaining 100% ZIP-spec compliant.
 */
export function patchZipLocalHeaderSizes(buffer: ArrayBuffer): ArrayBuffer {
  const bytes = new Uint8Array(buffer.slice(0));
  const len = bytes.length;
  if (len < 22 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    return buffer;
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // Locate End of Central Directory (PK\x05\x06) searching backwards
  let eocdOffset = -1;
  const minOffset = Math.max(0, len - 65557);
  for (let i = len - 22; i >= minOffset; i--) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x05 &&
      bytes[i + 3] === 0x06
    ) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) return buffer;

  const cdOffset = view.getUint32(eocdOffset + 16, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  if (cdOffset + cdSize > len) return buffer;

  let pos = cdOffset;
  const cdEnd = cdOffset + cdSize;
  while (pos + 46 <= cdEnd) {
    if (
      bytes[pos] !== 0x50 ||
      bytes[pos + 1] !== 0x4b ||
      bytes[pos + 2] !== 0x01 ||
      bytes[pos + 3] !== 0x02
    ) {
      break;
    }
    const crc32 = view.getUint32(pos + 16, true);
    const compSize = view.getUint32(pos + 20, true);
    const uncompSize = view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localHeaderOffset = view.getUint32(pos + 42, true);

    if (
      localHeaderOffset + 30 <= len &&
      bytes[localHeaderOffset] === 0x50 &&
      bytes[localHeaderOffset + 1] === 0x4b &&
      bytes[localHeaderOffset + 2] === 0x03 &&
      bytes[localHeaderOffset + 3] === 0x04
    ) {
      const localUncomp = view.getUint32(localHeaderOffset + 22, true);
      if (localUncomp === 0 && uncompSize > 0) {
        const lhFlags = view.getUint16(localHeaderOffset + 6, true);
        const cdFlags = view.getUint16(pos + 8, true);
        view.setUint16(localHeaderOffset + 6, lhFlags & ~0x0008, true);
        view.setUint16(pos + 8, cdFlags & ~0x0008, true);
        view.setUint32(localHeaderOffset + 14, crc32, true);
        view.setUint32(localHeaderOffset + 18, compSize, true);
        view.setUint32(localHeaderOffset + 22, uncompSize, true);
      }
    }

    pos += 46 + nameLen + extraLen + commentLen;
  }

  return bytes.buffer;
}

export function parseXtbArrayBuffer(
  buffer: ArrayBuffer,
  fileName: string
): ParsedXtbReport {
  const cleanBuffer = patchZipLocalHeaderSizes(buffer);
  const wb = XLSX.read(cleanBuffer, { type: 'array', cellDates: false });
  return parseXtbWorkbook(wb, fileName);
}
