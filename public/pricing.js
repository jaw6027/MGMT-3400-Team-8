// Amounts are integer cents. Delivery, protection and other charges are
// modeled as pass-through amounts. Commission is deducted from equipment value.
export function rentalPricing({
  equipment,
  commissionBps,
  delivery = 0,
  protection = 0,
  other = 0,
  directCost = 0,
}) {
  const commission = Math.round((equipment * commissionBps) / 10000);
  return {
    equipment,
    commissionBps,
    delivery,
    protection,
    other,
    directCost,
    commission,
    total: equipment + delivery + protection + other,
    ownerProceeds: equipment - commission,
    revenue: commission,
    contribution: commission - directCost,
  };
}
