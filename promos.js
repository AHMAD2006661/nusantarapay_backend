// ================================================================
// promos.js — Daftar promo (sinkron dengan promo_service.dart Flutter)
// ================================================================

const PROMOS = [
  {
    id: 'PROMO001',
    title: 'Cashback 50% Top Up',
    code: 'TOPUPBARU50',
    discountPercent: 0.5,
    discountFlat: 0,
    maxDiscount: 25000,
    minTransaction: 50000,
    appliesTo: ['topup'],
  },
  {
    id: 'PROMO002',
    title: 'Gratis Biaya Transfer',
    code: 'TRANSFERGRATIS',
    discountPercent: 0,
    discountFlat: 2500,
    maxDiscount: 2500,
    minTransaction: 10000,
    appliesTo: ['transfer'],
  },
  {
    id: 'PROMO003',
    title: 'Diskon Bayar Listrik',
    code: 'LISTRIKHEMAT',
    discountPercent: 0,
    discountFlat: 10000,
    maxDiscount: 10000,
    minTransaction: 50000,
    appliesTo: ['payment'],
  },
  {
    id: 'PROMO004',
    title: 'Cashback Pulsa 20%',
    code: 'PULSACASHBACK',
    discountPercent: 0.2,
    discountFlat: 0,
    maxDiscount: 15000,
    minTransaction: 20000,
    appliesTo: ['payment'],
  },
  {
    id: 'PROMO005',
    title: 'Double Cashback Internet',
    code: 'INTERNETX2',
    discountPercent: 0.15,
    discountFlat: 0,
    maxDiscount: 30000,
    minTransaction: 100000,
    appliesTo: ['payment'],
  },
  {
    id: 'PROMO006',
    title: 'Top Up Weekend',
    code: 'WEEKENDTOPUP',
    discountPercent: 0,
    discountFlat: 5000,
    maxDiscount: 5000,
    minTransaction: 100000,
    appliesTo: ['topup'],
  },
];

function findByCode(code) {
  return PROMOS.find(p => p.code.toUpperCase() === String(code).trim().toUpperCase());
}

function calcDiscount(promo, amount) {
  if (amount < promo.minTransaction) return 0;
  let d;
  if (promo.discountPercent > 0) {
    d = Math.round(amount * promo.discountPercent);
    if (promo.maxDiscount > 0 && d > promo.maxDiscount) d = promo.maxDiscount;
  } else {
    d = promo.discountFlat;
  }
  if (d > amount) d = amount;
  return d;
}

module.exports = { PROMOS, findByCode, calcDiscount };
