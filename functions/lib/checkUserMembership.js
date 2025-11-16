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
exports.checkUserMembership = functions.https.onRequest(async (req, res) => {
    try {
        // 1️⃣ Initialize Firebase Admin (only once)
        if (!admin.apps.length) {
            admin.initializeApp();
        }
        const db = admin.firestore();
        const userId = req.query.userId;
        if (!userId) {
            res.status(400).json({ error: "Missing userId" });
            return; // stop execution
        }
        const now = new Date();
        const membershipsRef = db.collection("membership");
        const userConfigRef = db.collection("user_configuration").doc(userId);
        const snapshot = await membershipsRef.where("userId", "==", userId).get();
        const batch = db.batch();
        const memberships = [];
        snapshot.forEach((doc) => {
            var _a, _b;
            const m = doc.data();
            const ref = doc.ref;
            const startDate = ((_a = m.startDate) === null || _a === void 0 ? void 0 : _a.toDate) ? m.startDate.toDate() : new Date(m.startDate);
            const endDate = ((_b = m.endDate) === null || _b === void 0 ? void 0 : _b.toDate) ? m.endDate.toDate() : (m.endDate ? new Date(m.endDate) : null);
            const status = (m.status || "").toLowerCase();
            if (status === Membership_1.MembershipStatus.INITIATED)
                return; // skip initiated
            // Transition logic
            if (status === Membership_1.MembershipStatus.PENDING && startDate <= now) {
                batch.update(ref, { status: Membership_1.MembershipStatus.ACTIVE, updatedAt: now });
                m.status = Membership_1.MembershipStatus.ACTIVE;
            }
            else if (status === Membership_1.MembershipStatus.ACTIVE && endDate && endDate < now) {
                batch.update(ref, {
                    status: Membership_1.MembershipStatus.EXPIRED,
                    terminationDate: now,
                    updatedAt: now,
                });
                m.status = Membership_1.MembershipStatus.EXPIRED;
                m.terminationDate = now;
            }
            memberships.push(Object.assign(Object.assign({}, m), { membershipId: doc.id }));
        });
        if (!snapshot.empty)
            await batch.commit();
        // Re-fetch after updates
        const refreshed = await membershipsRef.where("userId", "==", userId).get();
        const validMemberships = [];
        refreshed.forEach((doc) => {
            const m = doc.data();
            const status = (m.status || "").toLowerCase();
            if (status === Membership_1.MembershipStatus.ACTIVE || status === Membership_1.MembershipStatus.PENDING) {
                validMemberships.push(Object.assign(Object.assign({}, m), { membershipId: doc.id }));
            }
        });
        // Create free membership if none active/pending
        let activeMembership = null;
        if (validMemberships.length === 0) {
            const freeMembership = {
                userId,
                productId: null,
                tier: MembershipTier_1.MembershipTierCode.FREE,
                startDate: now,
                endDate: null,
                status: Membership_1.MembershipStatus.ACTIVE,
                createdAt: now,
                updatedAt: now,
                terminationDate: null,
                paymentIntentId: null,
            };
            const newDoc = await membershipsRef.add(freeMembership);
            activeMembership = Object.assign(Object.assign({}, freeMembership), { membershipId: newDoc.id });
            validMemberships.push(activeMembership);
        }
        else {
            // pick the most recent active membership (by startDate)
            const actives = validMemberships
                .filter((m) => (m.status || "").toLowerCase() === "active")
                .sort((a, b) => new Date(b.startDate).getTime() - new Date(a.startDate).getTime());
            if (actives.length > 0)
                activeMembership = actives[0];
        }
        // Update user_configuration.tier
        const userDoc = await userConfigRef.get();
        if (userDoc.exists) {
            await userConfigRef.update({
                tier: (activeMembership || validMemberships[0]).tier,
                updatedAt: now,
            });
        }
        else {
            // Create user_configuration if missing
            await userConfigRef.set({
                userId,
                country: "",
                language: "en",
                acceptedTerms: false,
                createdAt: now,
                updatedAt: now,
                currentMembership: (activeMembership || validMemberships[0]).tier,
            });
        }
        // Sort memberships by startDate descending
        validMemberships.sort((a, b) => new Date(b.startDate).getTime() - new Date(a.startDate).getTime());
        // Send response (DO NOT return)
        res.json({
            currentMembership: activeMembership || validMemberships[0],
            memberships: validMemberships,
        });
    }
    catch (error) {
        console.error("checkUserMembership error:", error);
        res.status(500).json({ error: error.message });
    }
});
//# sourceMappingURL=checkUserMembership.js.map