import type { OrderStatus } from './types.js';

const LEGAL_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  NEW: ['PENDING_VALIDATION'],
  PENDING_VALIDATION: ['REJECTED', 'APPROVED'],
  REJECTED: [],
  APPROVED: ['ROUTING', 'CANCEL_PENDING'],
  ROUTING: ['SENT_TO_SIMULATOR', 'SENT_TO_LP', 'REJECTED', 'CANCEL_PENDING'],
  SENT_TO_SIMULATOR: ['ACKNOWLEDGED', 'REJECTED'],
  SENT_TO_LP: ['ACKNOWLEDGED', 'REJECTED'],
  ACKNOWLEDGED: ['PARTIALLY_FILLED', 'FILLED', 'REJECTED', 'CANCEL_PENDING', 'EXPIRED'],
  PARTIALLY_FILLED: ['PARTIALLY_FILLED', 'FILLED', 'CANCEL_PENDING'],
  FILLED: [],
  CANCEL_PENDING: ['CANCELLED'],
  CANCELLED: [],
  EXPIRED: [],
};

export function canTransitionOrder(from: OrderStatus, to: OrderStatus): boolean {
  return LEGAL_TRANSITIONS[from]?.includes(to) ?? false;
}

export function assertOrderTransition(from: OrderStatus, to: OrderStatus): OrderStatus {
  if (!canTransitionOrder(from, to)) {
    throw new Error(`INVALID_STATE_TRANSITION: Cannot transition order from ${from} to ${to}`);
  }
  return to;
}
