// models/payment.ts
import * as admin from "firebase-admin";

export enum PaymentStatus {
  SUCCEEDED = "succeeded",
  PARTIALLY_REFUNDED = "partially_refunded",
  REFUNDED = "refunded",
  FAILED = "failed",
}

export interface Payment {
  userId: string;
  membershipId: string;          // link to Membership
  paymentIntentId: string;       // unique identifier
  productId?: string;
  tier?: string;
  amount: number;
  currency: string;
  chargeId: string;
  status: PaymentStatus;
  refundedAmount: number;
  createdAt: admin.firestore.Timestamp;
  updatedAt?: admin.firestore.Timestamp | null;
}
