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
exports.createCheckoutSession = functions.https.onRequest(async (req, res) => {
    try {
        const stripeSecretKey = process.env.STRIPE_SECRET_KEY;
        const stripe = new stripe_1.default(stripeSecretKey, { apiVersion: "2025-10-29.clover" });
        const { priceId, userId, successUrl, cancelUrl } = req.body;
        const session = await stripe.checkout.sessions.create({
            mode: "subscription",
            line_items: [{ price: priceId, quantity: 1 }],
            success_url: successUrl,
            cancel_url: cancelUrl,
            metadata: { userId },
        });
        res.json({ sessionId: session.id, url: session.url });
    }
    catch (error) {
        console.error("Error creating checkout session:", error);
        res.status(500).send(error.message);
    }
});
exports.handleStripeWebhook = functions.https.onRequest(async (req, res) => {
    var _a, _b;
    try {
        const stripeSecretKey = process.env.STRIPE_SECRET_KEY;
        const stripeEndpointSecret = process.env.STRIPE_WEBHOOK_SECRET;
        const stripe = new stripe_1.default(stripeSecretKey, { apiVersion: "2025-10-29.clover" });
        const sig = req.headers["stripe-signature"];
        let event;
        try {
            event = stripe.webhooks.constructEvent(req.rawBody, sig, stripeEndpointSecret);
        }
        catch (err) {
            console.error("❌ Webhook signature verification failed:", err.message);
            res.status(400).send(`Webhook Error: ${err.message}`);
            return;
        }
        if (event.type === "checkout.session.completed") {
            const session = event.data.object;
            const userId = (_a = session.metadata) === null || _a === void 0 ? void 0 : _a.userId;
            const membershipId = (_b = session.metadata) === null || _b === void 0 ? void 0 : _b.membershipId;
            // Example: update Firestore (uncomment when ready)
            await admin.firestore().collection("membership").doc(membershipId).set({
                status: Membership_1.MembershipStatus.ACTIVE,
                stripeSessionId: session.id,
                updatedDate: admin.firestore.FieldValue.serverTimestamp(),
            });
            console.log("✅ Membership activated for user:", userId);
        }
        else {
            console.log(`Unhandled event type: ${event.type}`);
        }
        res.status(200).send("Received");
    }
    catch (error) {
        console.error("Error handling webhook:", error);
        res.status(500).send(error.message);
    }
});
//# sourceMappingURL=StripeFunctions.js.map