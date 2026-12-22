// Parsing and validation of the fixed Investor Buddy portfolio CSV.
//
// Format (header row required, columns in any order, names exact, case-insensitive):
//   broker,symbol,exchange,quantity,average_price,currency,exchange_rate,first_bought_on,name
// Required: broker, symbol, exchange, quantity, average_price, currency, exchange_rate. Optional: first_bought_on, name.
// currency: the currency of average_price (INR for NSE/BSE, USD for US exchanges).
// exchange_rate: units of that currency per 1 US dollar when you bought (e.g. 88.40 for INR). USD rows: 1 or blank.
//
// Each broker that appears in the file is treated as a complete snapshot of that
// broker's holdings. Brokers that don't appear are left untouched.

export const COLUMNS = ['broker', 'symbol', 'exchange', 'quantity', 'average_price', 'currency', 'exchange_rate', 'first_bought_on', 'name'];
export const REQUIRED = ['broker', 'symbol', 'exchange', 'quantity', 'average_price', 'currency', 'exchange_rate'];
export const CURRENCIES = ['INR', 'USD'];
export const BROKERS = ['zerodha', 'indmoney', 'vested'];
export const EXCHANGES = ['NSE', 'BSE', 'NASDAQ', 'NYSE'];
export const INDIA = ['NSE', 'BSE'];
// Which exchanges each broker's account can hold.
export const BROKER_EXCHANGES = { zerodha: INDIA, vested: ['NASDAQ', 'NYSE'], indmoney: EXCHANGES };
export const MAX_ROWS = 5000;
export const MAX_BYTES = 1_000_000;

export const currencyFor = (exchange) => (INDIA.includes(exchange) ? 'INR' : 'USD');

export const TEMPLATE = [
  COLUMNS.join(','),
  'zerodha,HDFCBANK,NSE,40,1612.40,INR,84.10,2025-10-27,HDFC Bank',
  'zerodha,TITAN,NSE,15,3280,INR,85.60,2026-05-05,Titan Company',
  'indmoney,MSFT,NASDAQ,2,438.00,USD,1,2026-07-14,Microsoft',
  'vested,NVDA,NASDAQ,12.5,121.50,USD,1,,NVIDIA',
].join('\n') + '\n';

/** RFC 4180-style CSV parser: quotes, escaped quotes, CRLF, BOM. Returns rows of raw strings. */
export function parseCSV(text) {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const rows = [];
  let row = [], field = '', i = 0, quoted = false;
  while (i < text.length) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i += 2; continue; }
      if (c === '"') { quoted = false; i++; continue; }
      field += c; i++; continue;
    }
    if (c === '"' && field === '') { quoted = true; i++; continue; }
    if (c === ',') { row.push(field); field = ''; i++; continue; }
    if (c === '\r' || c === '\n') {
      row.push(field); rows.push(row); row = []; field = '';
      i += c === '\r' && text[i + 1] === '\n' ? 2 : 1; continue;
    }
    field += c; i++;
  }
  if (quoted) throw new Error('File ends inside a quoted field (unbalanced " character).');
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

// "1,612.40" -> 1612.4 (thousands separators allowed); anything else non-numeric is rejected.
function num(raw) {
  const s = raw.replace(/[,\s]/g, '');
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  return { value: Number(s), decimals: (s.split('.')[1] || '').length };
}

function isoDate(raw) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const d = new Date(raw + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === raw ? raw : null;
}

/**
 * Parse and validate an import file.
 * Returns { rows, errors, brokers }. When errors is non-empty nothing may be imported.
 * Each error: { line, column, value, message }. Line numbers are 1-based and count the header.
 */
export function parseImport(text, { today = new Date().toISOString().slice(0, 10) } = {}) {
  const errors = [];
  const err = (line, column, value, message) => errors.push({ line, column, value, message });
  if (typeof text !== 'string' || !text.trim()) return { rows: [], brokers: [], errors: [{ line: 0, column: null, value: null, message: 'The file is empty.' }] };
  if (Buffer.byteLength(text) > MAX_BYTES) return { rows: [], brokers: [], errors: [{ line: 0, column: null, value: null, message: `The file is larger than ${MAX_BYTES / 1e6} MB.` }] };

  let table;
  try { table = parseCSV(text); } catch (e) { return { rows: [], brokers: [], errors: [{ line: 0, column: null, value: null, message: e.message }] }; }

  const header = (table[0] || []).map((h) => h.trim().toLowerCase());
  const unknown = header.filter((h) => h && !COLUMNS.includes(h));
  const missing = REQUIRED.filter((c) => !header.includes(c));
  const dupes = header.filter((h, i) => h && header.indexOf(h) !== i);
  if (unknown.length || missing.length || dupes.length) {
    const parts = [];
    if (missing.length) parts.push(`missing column(s): ${missing.join(', ')}`);
    if (unknown.length) parts.push(`unknown column(s): ${unknown.join(', ')}`);
    if (dupes.length) parts.push(`repeated column(s): ${[...new Set(dupes)].join(', ')}`);
    return { rows: [], brokers: [], errors: [{ line: 1, column: null, value: null,
      message: `The header doesn't match the Investor Buddy format (${parts.join('; ')}). Expected: ${COLUMNS.join(',')}. ` +
               'Broker exports must be converted to this format first — download the template.' }] };
  }
  const col = Object.fromEntries(header.map((h, i) => [h, i]));

  const body = table.slice(1).map((cells, i) => ({ cells, line: i + 2 }))
    .filter(({ cells }) => cells.some((c) => c.trim() !== '')); // ignore blank lines
  if (!body.length) return { rows: [], brokers: [], errors: [{ line: 0, column: null, value: null, message: 'The file has a header but no holdings.' }] };
  if (body.length > MAX_ROWS) return { rows: [], brokers: [], errors: [{ line: 0, column: null, value: null, message: `Too many rows (${body.length}); the limit is ${MAX_ROWS}.` }] };

  const rows = [];
  const seen = new Map();
  for (const { cells, line } of body) {
    const get = (c) => (col[c] === undefined ? '' : (cells[col[c]] ?? '').trim());
    if (cells.length > header.length && cells.slice(header.length).some((c) => c.trim())) {
      err(line, null, null, `Row has ${cells.length} values but the header has ${header.length} columns (an unquoted comma?).`);
      continue;
    }
    const before = errors.length;

    const broker = get('broker').toLowerCase();
    if (!broker) err(line, 'broker', '', 'Broker is required.');
    else if (!BROKERS.includes(broker)) err(line, 'broker', get('broker'), `Broker must be one of: ${BROKERS.join(', ')}.`);

    const exchange = get('exchange').toUpperCase();
    if (!exchange) err(line, 'exchange', '', 'Exchange is required.');
    else if (!EXCHANGES.includes(exchange)) err(line, 'exchange', get('exchange'), `Exchange must be one of: ${EXCHANGES.join(', ')}.`);
    else if (BROKERS.includes(broker) && !BROKER_EXCHANGES[broker].includes(exchange))
      err(line, 'exchange', exchange, `${broker} accounts can only hold ${BROKER_EXCHANGES[broker].join('/')} stocks.`);

    const symbol = get('symbol').toUpperCase();
    if (!symbol) err(line, 'symbol', '', 'Symbol is required.');
    else if (!/^[A-Z0-9][A-Z0-9&.\-]{0,19}$/.test(symbol)) err(line, 'symbol', get('symbol'), 'Symbol may only contain letters, digits, & . - (max 20).');

    const q = num(get('quantity'));
    if (!get('quantity')) err(line, 'quantity', '', 'Quantity is required.');
    else if (!q || q.value <= 0) err(line, 'quantity', get('quantity'), 'Quantity must be a number greater than 0.');
    else if (q.decimals > 6) err(line, 'quantity', get('quantity'), 'Quantity can have at most 6 decimal places.');
    else if (INDIA.includes(exchange) && q.decimals > 0 && !Number.isInteger(q.value)) err(line, 'quantity', get('quantity'), 'Indian stocks must be whole shares.');

    const p = num(get('average_price'));
    if (!get('average_price')) err(line, 'average_price', '', 'Average price is required.');
    else if (!p) err(line, 'average_price', get('average_price'), 'Average price must be a plain number (no currency symbol).');
    else if (p.decimals > 4) err(line, 'average_price', get('average_price'), 'Average price can have at most 4 decimal places.');

    // currency must match the exchange; exchange_rate converts average_price to US dollars
    const currency = get('currency').toUpperCase();
    const expected = EXCHANGES.includes(exchange) ? currencyFor(exchange) : null;
    if (!currency) err(line, 'currency', '', 'Currency is required (INR or USD).');
    else if (!CURRENCIES.includes(currency)) err(line, 'currency', get('currency'), `Currency must be one of: ${CURRENCIES.join(', ')}.`);
    else if (expected && currency !== expected) err(line, 'currency', currency, `${exchange} stocks are priced in ${expected}.`);

    const rawRate = get('exchange_rate');
    const rate = rawRate ? num(rawRate) : null;
    let fx = null;
    if (currency === 'USD') {
      if (rawRate && (!rate || rate.value !== 1)) err(line, 'exchange_rate', rawRate, 'For USD the exchange rate is 1 (or leave it blank).');
      else fx = 1;
    } else if (CURRENCIES.includes(currency)) {
      if (!rawRate) err(line, 'exchange_rate', '', `Exchange rate is required: ${currency} per 1 US dollar (e.g. 88.40).`);
      else if (!rate || rate.value <= 0) err(line, 'exchange_rate', rawRate, 'Exchange rate must be a number greater than 0.');
      else if (rate.decimals > 6) err(line, 'exchange_rate', rawRate, 'Exchange rate can have at most 6 decimal places.');
      else if (currency === 'INR' && (rate.value < 20 || rate.value > 500))
        err(line, 'exchange_rate', rawRate, rate.value < 1 ? 'Use rupees per dollar (e.g. 88.40), not dollars per rupee.' : 'Rupees per dollar should be between 20 and 500.');
      else fx = rate.value;
    }

    const rawDate = get('first_bought_on');
    const first = rawDate ? isoDate(rawDate) : null;
    if (rawDate && !first) err(line, 'first_bought_on', rawDate, 'Date must be YYYY-MM-DD.');
    else if (first && first > today) err(line, 'first_bought_on', rawDate, 'Date is in the future.');

    const name = get('name');
    if (name.length > 200) err(line, 'name', name.slice(0, 20) + '…', 'Name is longer than 200 characters.');

    if (errors.length > before) continue;
    const key = `${broker}|${exchange}|${symbol}`;
    if (seen.has(key)) { err(line, 'symbol', symbol, `Duplicate of line ${seen.get(key)}: one row per broker and stock (add the quantities together).`); continue; }
    seen.set(key, line);
    rows.push({ line, broker, symbol, exchange, quantity: q.value, average_price: p.value, currency, exchange_rate: fx, first_bought_on: first, name: name || null });
  }
  return { rows, errors, brokers: [...new Set(rows.map((r) => r.broker))] };
}
