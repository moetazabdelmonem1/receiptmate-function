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
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.handleStripeWebhook = exports.createCheckoutSession = void 0;
const functions = __importStar(require("firebase-functions"));
const admin = __importStar(require("firebase-admin"));
const stripe_1 = __importDefault(require("stripe"));
const Membership_1 = require("./models/Membership");
if (!admin.apps.length)
    admin.initializeApp();
const db = admin.firestore();
exports.createCheckoutSession = functions.https.onCall(async (e, context) => {
    try {
        const { userId, tier, country, days } = e.data;
        const now = new Date();
        if (!userId || !tier || !country || !days) {
            throw new functions.https.HttpsError("invalid-argument", "Missing required fields: userId, tier, country, days");
        }
        const userDoc = await db.collection("user_configuration").doc(userId).get();
        if (!userDoc.exists) {
            throw new functions.https.HttpsError("not-found", `User with ID ${userId} not found`);
        }
        const tierDoc = await db.collection("membership_tier").doc(tier).get();
        if (!tierDoc.exists) {
            throw new functions.https.HttpsError("not-found", `Tier ${tier} not found`);
        }
        const tierData = tierDoc.data();
        const productId = tierData === null || tierData === void 0 ? void 0 : tierData.productId;
        if (!productId) {
            throw new functions.https.HttpsError("invalid-argument", `Tier ${tier} missing productId`);
        }
        const priceSnap = await db
            .collection("membership_price")
            .where("tier", "==", tier)
            .where("country", "==", country.toLowerCase())
            .where("days", "==", days)
            .limit(1)
            .get();
        if (priceSnap.empty) {
            throw new functions.https.HttpsError("not-found", `No price found for tier=${tier}, country=${country}, days=${days}`);
        }
        const priceData = priceSnap.docs[0].data();
        const priceId = priceData.priceId;
        if (!priceId) {
            throw new functions.https.HttpsError("invalid-argument", "Price missing for given tier/country/days");
        }
        // --- Cancel any existing INITIATED memberships
        const membershipRef = db.collection("membership");
        const existing = await membershipRef
            .where("userId", "==", userId)
            .where("status", "==", Membership_1.MembershipStatus.INITIATED)
            .get();
        const batch = db.batch();
        existing.forEach((doc) => {
            batch.update(doc.ref, {
                status: Membership_1.MembershipStatus.CANCELLED,
                updatedAt: now,
            });
        });
        if (!existing.empty)
            await batch.commit();
        // --- Create new INITIATED membership
        const newMembership = {
            userId,
            tier,
            country,
            days,
            status: Membership_1.MembershipStatus.INITIATED,
            startDate: now,
            endDate: null,
            createdAt: now,
            updatedAt: now,
            paymentIntentId: null,
            terminationDate: null,
        };
        const newMembershipDoc = await membershipRef.add(newMembership);
        const membershipId = newMembershipDoc.id;
        // --- Redirect URLs for WebView detection
        const hostingBaseUrl = process.env.HOSTING_BASE_URL;
        const successUrl = `${hostingBaseUrl}/membership/success.html?result=success&membershipId=${membershipId}&session_id={CHECKOUT_SESSION_ID}`;
        const cancelUrl = `${hostingBaseUrl}/membership/cancel.html?result=cancel&membershipId=${membershipId}`;
        // --- Create Stripe Checkout Session
        const stripeSecretKey = process.env.STRIPE_SECRET_KEY;
        const stripe = new stripe_1.default(stripeSecretKey, { apiVersion: "2025-10-29.clover" });
        const session = await stripe.checkout.sessions.create({
            mode: "payment",
            line_items: [{ price: priceId, quantity: 1 }],
            success_url: successUrl,
            cancel_url: cancelUrl,
            metadata: {
                userId,
                membershipId,
                tier,
                country,
                days: days.toString(),
            },
        });
        return {
            checkoutUrl: session.url,
            membershipId,
        };
    }
    catch (error) {
        console.error("createCheckoutSession error:", error);
        throw new functions.https.HttpsError("internal", error.message || "Internal server error");
    }
});
exports.handleStripeWebhook = functions.https.onRequest(async (req, res) => {
    var _a, _b, _c;
    const stripe = new stripe_1.default(process.env.STRIPE_SECRET_KEY, { apiVersion: "2025-10-29.clover" });
    const endpointSecret = process.env.STRIPE_WEBHOOK_SECRET;
    const sig = req.headers["stripe-signature"];
    let event;
    try {
        if (!sig)
            throw new Error("Missing Stripe signature");
        event = stripe.webhooks.constructEvent(req.rawBody, sig, endpointSecret);
    }
    catch (err) {
        console.error("⚠️ Webhook signature verification failed.", err.message);
        res.status(400).send(`Webhook Error: ${err.message}`);
        return;
    }
    switch (event.type) {
        case "checkout.session.completed": {
            const session = event.data.object;
            const membershipId = (_a = session.metadata) === null || _a === void 0 ? void 0 : _a.membershipId;
            if (!membershipId) {
                console.warn("No membershipId in session metadata, skipping activation.");
                break;
            }
            const membershipRef = db.collection("membership").doc(membershipId);
            const membershipSnap = await membershipRef.get();
            if (!membershipSnap.exists) {
                console.warn(`Membership ${membershipId} not found.`);
                break;
            }
            const membershipData = membershipSnap.data();
            const days = (_b = membershipData === null || membershipData === void 0 ? void 0 : membershipData.days) !== null && _b !== void 0 ? _b : 0;
            const startDate = new Date();
            const endDate = days > 0 ? new Date(startDate.getTime() + days * 24 * 60 * 60 * 1000) : null;
            await membershipRef.update({
                status: Membership_1.MembershipStatus.ACTIVE,
                startDate,
                endDate,
                updatedAt: new Date(),
            });
            console.log(`✅ Membership ${membershipId} activated: start=${startDate}, end=${endDate}`);
            break;
        }
        case "checkout.session.expired": {
            const expiredSession = event.data.object;
            const expiredMembershipId = (_c = expiredSession.metadata) === null || _c === void 0 ? void 0 : _c.membershipId;
            if (expiredMembershipId) {
                const membershipRef = db.collection("membership").doc(expiredMembershipId);
                await membershipRef.update({
                    status: Membership_1.MembershipStatus.CANCELLED,
                    updatedAt: new Date(),
                });
                console.log(`⚠️ Membership ${expiredMembershipId} cancelled due to session expiration`);
            }
            break;
        }
        default:
            console.log(`Unhandled event type ${event.type}`);
    }
    res.json({ received: true });
});
//# sourceMappingURL=stripe.js.map