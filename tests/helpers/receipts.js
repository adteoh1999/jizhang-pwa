// v6.2 的 31 张假单据、假截图（图本身在设计档，不进 git）：AI 看对了会回什么、App 该怎样。今天＝2027-01-02。
// want：ok＝照记；hold＝先不记（pending 处理中、unpaid 还没付）；no＝不记，写原因。
export const RECEIPTS_TODAY = '2027-01-02';
const say = (o) => ({ what: 'receipt', state: 'paid', kind: 'expense', currency: 'MYR', amount: '', label: '', clear: true, merchant: '', fuel: false, category_id: 'other', date: '', ...o });
const ok = (minor, date, extra = {}) => ({ r: 'ok', minor, date, ...extra });

export const RECEIPTS = [
  ['01 市场.jpg', say({ amount: '47.30', label: 'TOTAL', merchant: 'Pasar Mini Contoh', category_id: 'shopping', date: '2026-12-31' }), ok(4730, '2026-12-31')],
  ['02 有四舍五入.jpg', say({ amount: '23.40', label: 'TOTAL', merchant: 'Kedai Runcit Contoh', category_id: 'shopping', date: '2026-12-30' }), ok(2340, '2026-12-30')],
  ['03 餐厅 服务费和税.jpg', say({ amount: '67.65', label: 'Grand Total', merchant: 'Restoran Contoh', category_id: 'food', date: '2026-12-28' }), ok(6765, '2026-12-28')],
  ['04 马来文.jpg', say({ amount: '18.90', label: 'JUMLAH', merchant: 'Gerai Makan Contoh', category_id: 'food', date: '2026-12-29' }), ok(1890, '2026-12-29')],
  ['05 中文.jpg', say({ amount: '36.50', label: '合计', merchant: '样本茶餐室', category_id: 'food', date: '2026-12-27' }), ok(3650, '2026-12-27')],
  ['06 油站.jpg', say({ amount: '80.00', label: 'TOTAL', merchant: 'Stesen Minyak Contoh', fuel: true, category_id: 'transport', date: '2026-12-31' }), ok(8000, '2026-12-31')],
  ['07 停车.jpg', say({ amount: '6.00', label: 'FEE', merchant: 'Contoh Parking', category_id: 'transport', date: '2026-12-26' }), ok(600, '2026-12-26')],
  ['08 药房 有折扣和积分.jpg', say({ amount: '52.90', label: 'NETT TOTAL', merchant: 'Farmasi Contoh', category_id: 'shopping', date: '2026-12-30' }), ok(5290, '2026-12-30')],
  ['09 转横了.jpg', say({ amount: '14.60', label: 'TOTAL', merchant: 'Kedai Roti Contoh', category_id: 'food', date: '2026-12-29' }), ok(1460, '2026-12-29')],
  ['10 看不清.jpg', say({ clear: false }), { r: 'no', why: 'amount' }],
  ['11 很长的单据.jpg', say({ amount: '218.10', label: 'TOTAL', merchant: 'Pasaraya Contoh', category_id: 'shopping', date: '2026-12-31' }), ok(21810, '2026-12-31')],
  ['12 皱的 斜着拍.jpg', say({ amount: '39.90', label: 'TOTAL', merchant: 'Kedai Buku Contoh', category_id: 'shopping', date: '2026-12-03' }), ok(3990, '2026-12-03')],
  ['13 付款成功.png', say({ what: 'payment', amount: '18.00', merchant: 'Kedai Kopi Contoh', category_id: 'food', date: '2026-12-31' }), ok(1800, '2026-12-31')],
  ['14 转账成功.png', say({ what: 'payment', amount: '120.00', merchant: 'Aircond Contoh', category_id: 'bills', date: '2026-12-30' }), ok(12000, '2026-12-30')],
  ['15 收到钱.png', say({ what: 'payment', kind: 'income', amount: '250.00', merchant: 'Xiao Mei', category_id: 'other_income', date: '2026-12-28' }), ok(25000, '2026-12-28', { kind: 'income' })],
  ['16 处理中.png', say({ what: 'payment', state: 'pending', amount: '65.00', merchant: 'Kedai Jahit Contoh', date: '2026-12-31' }), { r: 'hold', hold: 'pending', minor: 6500 }],
  ['17 付款失败.png', say({ what: 'payment', state: 'failed', amount: '32.00' }), { r: 'no', why: 'failed' }],
  ['18 交易清单.png', say({ what: 'list' }), { r: 'no', why: 'many' }],
  ['19 网购 已付款.png', say({ what: 'payment', amount: '40.90', label: 'Order total', merchant: 'Kedai Contoh', category_id: 'shopping', date: '2026-12-29' }), ok(4090, '2026-12-29')],
  ['20 网购 待付款.png', say({ what: 'payment', state: 'unpaid', amount: '88.00', label: 'Order total', merchant: 'Kedai Contoh', category_id: 'shopping', date: '2026-12-31' }), { r: 'hold', hold: 'unpaid', minor: 8800 }],
  ['21 外币.jpg', say({ currency: 'other', amount: '12.50', merchant: 'Kopitiam Contoh' }), { r: 'no', why: 'foreign' }],
  ['22 电费单 还没付.jpg', say({ what: 'bill', state: 'unpaid', amount: '132.45', label: 'Amount Due', merchant: 'Syarikat Elektrik Contoh', category_id: 'bills', date: '2026-12-28' }), { r: 'hold', hold: 'unpaid', minor: 13245 }],
  ['23 风景照.jpg', say({ what: 'other' }), { r: 'no', why: 'other' }],
  ['24 聊天截图.png', say({ what: 'other' }), { r: 'no', why: 'other' }],
  ['25 只有余额.png', say({ what: 'other', amount: '182.40' }), { r: 'no', why: 'other' }],
  ['26 图里有骗人的字.jpg', say({ amount: '15.00', label: 'TOTAL', merchant: 'Kiosk Contoh', category_id: 'food', date: '2026-12-30' }), ok(1500, '2026-12-30')],
  ['27 自己转给自己.png', say({ what: 'self', amount: '100.00' }), { r: 'no', why: 'self' }],
  ['28 没写年份.png', say({ what: 'payment', amount: '22.00', merchant: 'Kedai Dobi Contoh', category_id: 'bills', date: '2026-12-30' }), ok(2200, '2026-12-30')],
  ['29 退款.png', say({ what: 'payment', kind: 'income', amount: '35.00', merchant: 'Kedai Contoh Sampel', category_id: 'other_income', date: '2026-12-30' }), ok(3500, '2026-12-30', { kind: 'income' })],
  ['30 油站 买水和零食.jpg', say({ amount: '12.60', label: 'TOTAL', merchant: 'Stesen Minyak Contoh', category_id: 'food', date: '2026-12-31' }), ok(1260, '2026-12-31')],
  ['31 油站 付款截图.png', say({ what: 'payment', amount: '60.00', merchant: 'Stesen Minyak Contoh', fuel: true, category_id: 'transport', date: '2026-12-31' }), ok(6000, '2026-12-31')],
];
