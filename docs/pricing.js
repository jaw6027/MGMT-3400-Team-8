// Amounts are integer cents. Delivery, protection and other charges are
// modeled as pass-through amounts. Commission is deducted from equipment value.
export const demoProtectionFee = 300;

export function rentalPricing({
  equipment,
  commissionBps,
  delivery = 0,
  deliveryToOwner = 0,
  protection = 0,
  other = 0,
  directCost = 0,
}) {
  const commission = Math.round((equipment * commissionBps) / 10000);
  return {
    equipment,
    commissionBps,
    delivery,
    deliveryToOwner,
    protection,
    other,
    directCost,
    commission,
    total: equipment + delivery + protection + other,
    ownerProceeds: equipment - commission + deliveryToOwner,
    revenue: commission,
    contribution: commission - directCost,
  };
}

export const demoCheckoutPolicy = {
  commissionBps: 1200,
  serviceBps: 500,
  taxBps: 825,
  depositThreshold: 3000,
  depositPerUnit: 2500,
  lateRateBps: 15000,
};

export function checkoutPricing(lines, { delivery = 0, protection = 0, lateDays = 1 } = {}) {
  const policy = demoCheckoutPolicy;
  const equipment = lines.reduce((sum, line) => sum + line.dailyRate * line.quantity * line.days, 0);
  const service = Math.round(equipment * policy.serviceBps / 10000);
  const taxable = equipment + service + delivery + protection;
  const tax = Math.round(taxable * policy.taxBps / 10000);
  const deposit = lines.reduce((sum, line) =>
    sum + (line.dailyRate >= policy.depositThreshold ? line.quantity * policy.depositPerUnit : 0), 0);
  const lateFee = lines.reduce((sum, line) =>
    sum + Math.round(line.dailyRate * line.quantity * lateDays * policy.lateRateBps / 10000), 0);
  const base = rentalPricing({
    equipment,
    commissionBps: policy.commissionBps,
    delivery,
    deliveryToOwner: delivery,
    protection,
  });
  return {
    equipment, service, delivery, protection, tax, deposit, lateDays, lateFee,
    serviceBps: policy.serviceBps,
    taxBps: policy.taxBps,
    lateRateBps: policy.lateRateBps,
    estimatedTotal: taxable + tax + deposit,
    ownerCommission: base.commission,
    ownerProceeds: base.ownerProceeds,
  };
}
