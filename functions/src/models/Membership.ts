// models/membership.ts
import * as admin from "firebase-admin";
import { MembershipTierCode } from "./MembershipTier";

export enum MembershipStatus {
  INITIATED = "initiated",
  ACTIVE = "active",
  EXPIRED = "expired",
  PENDING = "pending",
  CANCELLED = "cancelled"
}

export interface Membership {
  membershipId?: string;           // Firestore document ID
  userId: string;
  tier: MembershipTierCode;
  startDate: admin.firestore.Timestamp;
  endDate?: admin.firestore.Timestamp | null;
  status?: MembershipStatus;
  terminationDate?: admin.firestore.Timestamp | null;
  paymentIntentId?: string | null;
  createdAt: admin.firestore.Timestamp;
  updatedAt?: admin.firestore.Timestamp | null;
}