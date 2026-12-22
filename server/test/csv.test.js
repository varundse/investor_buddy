import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCSV, parseImport, TEMPLATE } from '../src/csv.js';

const H = 'broker,symbol,exchange,quantity,average_price,currency,exchange_rate,first_bought_on,name\n';
const msgs = (r) => r.errors.map((e) => `${e.line}:${e.column}:${e.message}`);

test('template parses cleanly', () => {
  const r = parseImport(TEMPLATE, { today: '2026-12-16' });
  assert.deepEqual(r.errors, []);
  assert.equal(r.rows.length, 4);
  assert.deepEqual(r.brokers, ['zerodha', 'indmoney', 'vested']);
  assert.equal(r.rows[3].quantity, 12.5);
  assert.equal(r.rows[3].first_bought_on, null);
  assert.deepEqual(r.rows.map((x) => [x.currency, x.exchange_rate]), [['INR', 84.1], ['INR', 85.6], ['USD', 1], ['USD', 1]]);
});

test('CSV parser: quotes, escaped quotes, CRLF, BOM, trailing newline', () => {
  assert.deepEqual(parseCSV('﻿a,"b,c","d ""e"""\r\n1,2,3\r\n'), [['a', 'b,c', 'd "e"'], ['1', '2', '3']]);
  assert.throws(() => parseCSV('a,"b\n'), /unbalanced/);
});

test('header: any order and case, but exact names', () => {
  const r = parseImport('Quantity,SYMBOL,exchange,broker,average_price,Exchange_Rate,currency\n3,infy,nse,Zerodha,"1,540.50",88.4,inr\n', { today: '2026-12-16' });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.rows[0], { line: 2, broker: 'zerodha', symbol: 'INFY', exchange: 'NSE', quantity: 3, average_price: 1540.5, currency: 'INR', exchange_rate: 88.4, first_bought_on: null, name: null });
  const kite = parseImport('Instrument,Qty.,Avg. cost,LTP\nINFY,3,1540,1585\n');
  assert.equal(kite.errors.length, 1);
  assert.match(kite.errors[0].message, /missing column\(s\): broker, symbol, exchange, quantity, average_price, currency, exchange_rate; unknown column\(s\): instrument/);
});

test('row validation messages', () => {
  const r = parseImport(H + [
    'kite,INFY,NSE,3,1540,INR,88,,',          // bad broker
    'zerodha,MSFT,NASDAQ,1,400,USD,1,,',      // zerodha can't hold US
    'vested,AAPL,NASDAQ,0,200,USD,1,,',       // qty 0
    'zerodha,INFY,NSE,2.5,1540,INR,88,,',      // fractional India
    'vested,AAPL,NASDAQ,1,$200,USD,1,,',      // currency symbol
    'vested,AAPL,NASDAQ,1,200,USD,1,2026-02-30,', // bad date
    'vested,AAPL,NASDAQ,1,200,USD,1,2027-01-01,', // future
    'indmoney,BRK.B,NYSE,1.123456,450.1234,USD,,,Berkshire', // ok (USD rate blank = 1)
    'indmoney,brk.b,nyse,2,450,USD,1,,',      // duplicate of previous
    'zerodha,M&M,NSE,5,2900,INR,83.25,,',         // ok, symbol with &
    'zerodha,INFY,NSE,3,1540,INR,88,,,extra',  // too many values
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
    '12:null:Row has 10 values but the header has 9 columns (an unquoted comma?).',
  ]);
  assert.deepEqual(r.rows.map((x) => [x.symbol, x.currency, x.exchange_rate]), [['BRK.B', 'USD', 1], ['M&M', 'INR', 83.25]]);
});

test('currency and exchange rate rules', () => {
  const r = parseImport(H + [
    'zerodha,INFY,NSE,3,1540,,88,,',       // currency missing
    'zerodha,INFY,NSE,3,1540,EUR,88,,',    // unknown currency
    'zerodha,TCS,NSE,3,1540,USD,1,,',      // NSE is INR
    'zerodha,WIPRO,NSE,3,540,INR,,,',      // INR needs a rate
    'zerodha,ITC,NSE,3,440,INR,0.0113,,',  // inverted (dollars per rupee)
    'zerodha,LT,NSE,3,3400,INR,abc,,',     // not a number
    'vested,AAPL,NASDAQ,1,200,USD,88,,',   // USD rate must be 1
    'vested,MSFT,NASDAQ,1,400,usd,1.000,,', // ok
  ].join('\n'), { today: '2026-12-16' });
  assert.deepEqual(msgs(r), [
    '2:currency:Currency is required (INR or USD).',
    '3:currency:Currency must be one of: INR, USD.',
    '4:currency:NSE stocks are priced in INR.',
    '5:exchange_rate:Exchange rate is required: INR per 1 US dollar (e.g. 88.40).',
    '6:exchange_rate:Use rupees per dollar (e.g. 88.40), not dollars per rupee.',
    '7:exchange_rate:Exchange rate must be a number greater than 0.',
    '8:exchange_rate:For USD the exchange rate is 1 (or leave it blank).',
  ]);
  assert.deepEqual(r.rows.map((x) => [x.symbol, x.currency, x.exchange_rate]), [['MSFT', 'USD', 1]]);
});

test('empty and header-only files', () => {
  assert.match(parseImport('').errors[0].message, /empty/);
  assert.match(parseImport(H).errors[0].message, /no holdings/);
});
