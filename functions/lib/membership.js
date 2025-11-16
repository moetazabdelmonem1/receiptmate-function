"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.checkUserMembership = void 0;
const functions = __importStar(require("firebase-functions"));
const admin = __importStar(require("firebase-admin"));
const Membership_1 = require("./models/Membership");
const MembershipTier_1 = require("./models/MembershipTier");
// Initialize Firebase Admin once
if (!admin.apps.length)
    admin.initializeApp();
const db = admin.firestore();
exports.checkUserMembership = functions.https.onCall(async (e, context) => {
    var _a;
    try {
        const userId = (_a = e.data) === null || _a === void 0 ? void 0 : _a.userId;
        if (!userId) {
            throw new functions.https.HttpsError("invalid-argument", "Missing userId");
        }
        const now = new Date();
        const membershipsRef = db.collection("membership");
        // Fetch all user memberships
        const snapshot = await membershipsRef.where("userId", "==", userId).get();
        const batch = db.batch();
        const memberships = [];
        snapshot.forEach((doc) => {
            var _a, _b, _c, _d, _e, _f;
            const m = doc.data();
            const ref = doc.ref;
            // Safely parse dates
            const startDate = (_c = (_b = (_a = m.startDate) === null || _a === void 0 ? void 0 : _a.toDate) === null || _b === void 0 ? void 0 : _b.call(_a)) !== null && _c !== void 0 ? _c : (m.startDate ? new Date(m.startDate) : now);
            const endDate = (_f = (_e = (_d = m.endDate) === null || _d === void 0 ? void 0 : _d.toDate) === null || _e === void 0 ? void 0 : _e.call(_d)) !== null && _f !== void 0 ? _f : (m.endDate ? new Date(m.endDate) : null);
            const status = (m.status || "").toLowerCase();
            // Handle transitions
            switch (status) {
                case Membership_1.MembershipStatus.PENDING:
                    if (startDate <= now) {
                        batch.update(ref, { status: Membership_1.MembershipStatus.ACTIVE, updatedAt: now });
                        m.status = Membership_1.MembershipStatus.ACTIVE;
                    }
                    break;
                case Membership_1.MembershipStatus.ACTIVE:
                    if (endDate && endDate < now) {
                        batch.update(ref, {
                            status: Membership_1.MembershipStatus.EXPIRED,
                            terminationDate: now,
                            updatedAt: now,
                        });
                        m.status = Membership_1.MembershipStatus.EXPIRED;
                        m.terminationDate = now;
                    }
                    break;
                case Membership_1.MembershipStatus.INITIATED:
                    if (startDate <= now) {
                        batch.update(ref, { status: Membership_1.MembershipStatus.CANCELLED, updatedAt: now });
                        m.status = Membership_1.MembershipStatus.CANCELLED;
                    }
                    break;
            }
            // Convert dates to ISO strings for safe Dart parsing
            memberships.push(Object.assign(Object.assign({}, m), { membershipId: doc.id, startDate: startDate.toISOString(), endDate: endDate ? endDate.toISOString() : null, terminationDate: m.terminationDate ? new Date(m.terminationDate).toISOString() : null }));
        });
        if (!snapshot.empty)
            await batch.commit();
        // Refetch memberships after updates
        const refreshedSnapshot = await membershipsRef.where("userId", "==", userId).get();
        const validMemberships = [];
        refreshedSnapshot.forEach((doc) => {
            var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l, _m;
            const m = doc.data();
            const status = (m.status || "").toLowerCase();
            if ([Membership_1.MembershipStatus.ACTIVE, Membership_1.MembershipStatus.PENDING].includes(status)) {
                validMemberships.push(Object.assign(Object.assign({}, m), { membershipId: doc.id, startDate: (_d = (_c = (_b = (_a = m.startDate) === null || _a === void 0 ? void 0 : _a.toDate) === null || _b === void 0 ? void 0 : _b.call(_a)) === null || _c === void 0 ? void 0 : _c.toISOString()) !== null && _d !== void 0 ? _d : m.startDate, endDate: (_h = (_g = (_f = (_e = m.endDate) === null || _e === void 0 ? void 0 : _e.toDate) === null || _f === void 0 ? void 0 : _f.call(_e)) === null || _g === void 0 ? void 0 : _g.toISOString()) !== null && _h !== void 0 ? _h : m.endDate, terminationDate: (_m = (_l = (_k = (_j = m.terminationDate) === null || _j === void 0 ? void 0 : _j.toDate) === null || _k === void 0 ? void 0 : _k.call(_j)) === null || _l === void 0 ? void 0 : _l.toISOString()) !== null && _m !== void 0 ? _m : m.terminationDate }));
            }
        });
        // Create FREE membership if none exists
        let activeMembership = null;
        if (validMemberships.length === 0) {
            const freeMembership = {
                userId,
                tier: MembershipTier_1.MembershipTierCode.FREE,
                startDate: now.toISOString(),
                endDate: null,
                status: Membership_1.MembershipStatus.ACTIVE,
                createdAt: now.toISOString(),
                updatedAt: now.toISOString(),
                terminationDate: null,
                paymentIntentId: null,
            };
            const newDoc = await membershipsRef.add(freeMembership);
            activeMembership = Object.assign(Object.assign({}, freeMembership), { membershipId: newDoc.id });
            validMemberships.push(activeMembership);
        }
        else {
            // Pick most recent active membership
            const actives = validMemberships
                .filter((m) => { var _a; return ((_a = m.status) === null || _a === void 0 ? void 0 : _a.toLowerCase()) === Membership_1.MembershipStatus.ACTIVE; })
                .sort((a, b) => new Date(b.startDate).getTime() - new Date(a.startDate).getTime());
            if (actives.length > 0)
                activeMembership = actives[0];
        }
        // Sort memberships descending by startDate
        validMemberships.sort((a, b) => new Date(b.startDate).getTime() - new Date(a.startDate).getTime());
        return {
            currentMembership: activeMembership || validMemberships[0],
            memberships: validMemberships,
        };
    }
    catch (error) {
        console.error("checkUserMembershipCallable error:", error);
        throw new functions.https.HttpsError("internal", error.message || "Internal server error");
    }
});
//# sourceMappingURL=membership.js.map