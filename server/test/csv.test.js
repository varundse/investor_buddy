import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCSV, parseImport, TEMPLATE } from '../src/csv.js';

const H = 'broker,symbol,exchange,quantity,average_price,first_bought_on,name\n';
const msgs = (r) => r.errors.map((e) => `${e.line}:${e.column}:${e.message}`);

test('template parses cleanly', () => {
  const r = parseImport(TEMPLATE, { today: '2026-12-16' });
  assert.deepEqual(r.errors, []);
  assert.equal(r.rows.length, 4);
  assert.deepEqual(r.brokers, ['zerodha', 'indmoney', 'vested']);
  assert.equal(r.rows[3].quantity, 12.5);
  assert.equal(r.rows[3].first_bought_on, null);
});

test('CSV parser: quotes, escaped quotes, CRLF, BOM, trailing newline', () => {
  assert.deepEqual(parseCSV('﻿a,"b,c","d ""e"""\r\n1,2,3\r\n'), [['a', 'b,c', 'd "e"'], ['1', '2', '3']]);
  assert.throws(() => parseCSV('a,"b\n'), /unbalanced/);
});

test('header: any order and case, but exact names', () => {
  const r = parseImport('Quantity,SYMBOL,exchange,broker,average_price\n3,infy,nse,Zerodha,"1,540.50"\n', { today: '2026-12-16' });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.rows[0], { line: 2, broker: 'zerodha', symbol: 'INFY', exchange: 'NSE', quantity: 3, average_price: 1540.5, first_bought_on: null, name: null });
  const kite = parseImport('Instrument,Qty.,Avg. cost,LTP\nINFY,3,1540,1585\n');
  assert.equal(kite.errors.length, 1);
  assert.match(kite.errors[0].message, /missing column\(s\): broker, symbol, exchange, quantity, average_price; unknown column\(s\): instrument/);
});

test('row validation messages', () => {
  const r = parseImport(H + [
    'kite,INFY,NSE,3,1540,,',          // bad broker
    'zerodha,MSFT,NASDAQ,1,400,,',      // zerodha can't hold US
    'vested,AAPL,NASDAQ,0,200,,',       // qty 0
    'zerodha,INFY,NSE,2.5,1540,,',      // fractional India
    'vested,AAPL,NASDAQ,1,$200,,',      // currency symbol
    'vested,AAPL,NASDAQ,1,200,2026-02-30,', // bad date
    'vested,AAPL,NASDAQ,1,200,2027-01-01,', // future
    'indmoney,BRK.B,NYSE,1.123456,450.1234,,Berkshire', // ok
    'indmoney,brk.b,nyse,2,450,,',      // duplicate of previous
    'zerodha,M&M,NSE,5,2900,,',         // ok, symbol with &
    'zerodha,INFY,NSE,3,1540,,,extra',  // too many values
    '',                                  // blank line ignored
  ].join('\n'), { today: '2026-12-16' });
  assert.deepEqual(msgs(r), [
    '2:broker:Broker must be one of: zerodha, indmoney, vested.',
    '3:exchange:zerodha accounts can only hold NSE/BSE stocks.',
    '4:quantity:Quantity must be a number greater than 0.',
    '5:quantity:Indian stocks must be whole shares.',
    '6:average_price:Average price must be a plain number (no currency symbol).',
    '7:first_bought_on:Date must be YYYY-MM-DD.',
    '8:first_bought_on:Date is in the future.',
    '10:symbol:Duplicate of line 9: one row per broker and stock (add the quantities together).',
    '12:null:Row has 8 values but the header has 7 columns (an unquoted comma?).',
  ]);
  assert.deepEqual(r.rows.map((x) => x.symbol), ['BRK.B', 'M&M']);
});

test('empty and header-only files', () => {
  assert.match(parseImport('').errors[0].message, /empty/);
  assert.match(parseImport(H).errors[0].message, /no holdings/);
});
