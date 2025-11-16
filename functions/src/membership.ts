import * as functions from "firebase-functions";
import * as admin from "firebase-admin";
import { MembershipStatus } from "./models/Membership";
import { MembershipTierCode } from "./models/MembershipTier";

// Initialize Firebase Admin once
if (!admin.apps.length) admin.initializeApp();
const db = admin.firestore();

export const checkUserMembership = functions.https.onCall(
  async (e, context) => {
    try {
      const userId = e.data?.userId;
      if (!userId) {
        throw new functions.https.HttpsError(
          "invalid-argument",
          "Missing userId"
        );
      }

      const now = new Date();
      const membershipsRef = db.collection("membership");

      // Fetch all user memberships
      const snapshot = await membershipsRef.where("userId", "==", userId).get();
      const batch = db.batch();
      const memberships: any[] = [];

      snapshot.forEach((doc) => {
        const m = doc.data();
        const ref = doc.ref;

        // Safely parse dates
        const startDate =
          m.startDate?.toDate?.() ??
          (m.startDate ? new Date(m.startDate) : now);
        const endDate =
          m.endDate?.toDate?.() ??
          (m.endDate ? new Date(m.endDate) : null);

        const status = (m.status || "").toLowerCase();

        // Handle transitions
        switch (status) {
          case MembershipStatus.PENDING:
            if (startDate <= now) {
              batch.update(ref, { status: MembershipStatus.ACTIVE, updatedAt: now });
              m.status = MembershipStatus.ACTIVE;
            }
            break;

          case MembershipStatus.ACTIVE:
            if (endDate && endDate < now) {
              batch.update(ref, {
                status: MembershipStatus.EXPIRED,
                terminationDate: now,
                updatedAt: now,
              });
              m.status = MembershipStatus.EXPIRED;
              m.terminationDate = now;
            }
            break;

          case MembershipStatus.INITIATED:
            if (startDate <= now) {
              batch.update(ref, { status: MembershipStatus.CANCELLED, updatedAt: now });
              m.status = MembershipStatus.CANCELLED;
            }
            break;
        }

        // Convert dates to ISO strings for safe Dart parsing
        memberships.push({
          ...m,
          membershipId: doc.id,
          startDate: startDate.toISOString(),
          endDate: endDate ? endDate.toISOString() : null,
          terminationDate: m.terminationDate ? new Date(m.terminationDate).toISOString() : null,
        });
      });

      if (!snapshot.empty) await batch.commit();

      // Refetch memberships after updates
      const refreshedSnapshot = await membershipsRef.where("userId", "==", userId).get();
      const validMemberships: any[] = [];

      refreshedSnapshot.forEach((doc) => {
        const m = doc.data();
        const status = (m.status || "").toLowerCase();
        if ([MembershipStatus.ACTIVE, MembershipStatus.PENDING].includes(status)) {
          validMemberships.push({
            ...m,
            membershipId: doc.id,
            startDate: m.startDate?.toDate?.()?.toISOString() ?? m.startDate,
            endDate: m.endDate?.toDate?.()?.toISOString() ?? m.endDate,
            terminationDate: m.terminationDate?.toDate?.()?.toISOString() ?? m.terminationDate,
          });
        }
      });

      // Create FREE membership if none exists
      let activeMembership: any | null = null;
      if (validMemberships.length === 0) {
        const freeMembership = {
          userId,
          tier: MembershipTierCode.FREE,
          startDate: now.toISOString(),
          endDate: null,
          status: MembershipStatus.ACTIVE,
          createdAt: now.toISOString(),
          updatedAt: now.toISOString(),
          terminationDate: null,
          paymentIntentId: null,
        };

        const newDoc = await membershipsRef.add(freeMembership);
        activeMembership = { ...freeMembership, membershipId: newDoc.id };
        validMemberships.push(activeMembership);
      } else {
        // Pick most recent active membership
        const actives = validMemberships
          .filter((m) => m.status?.toLowerCase() === MembershipStatus.ACTIVE)
          .sort((a, b) => new Date(b.startDate).getTime() - new Date(a.startDate).getTime());
        if (actives.length > 0) activeMembership = actives[0];
      }

      // Sort memberships descending by startDate
      validMemberships.sort((a, b) => new Date(b.startDate).getTime() - new Date(a.startDate).getTime());

      return {
        currentMembership: activeMembership || validMemberships[0],
        memberships: validMemberships,
      };
    } catch (error: any) {
      console.error("checkUserMembershipCallable error:", error);
      throw new functions.https.HttpsError(
        "internal",
        error.message || "Internal server error"
      );
    }
  }
);