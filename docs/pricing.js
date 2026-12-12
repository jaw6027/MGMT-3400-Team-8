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
