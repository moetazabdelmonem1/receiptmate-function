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
exports.getMembershipTiers = void 0;
const functions = __importStar(require("firebase-functions/v2/https"));
const admin = __importStar(require("firebase-admin"));
const stripe_1 = __importDefault(require("stripe"));
if (!admin.apps.length)
    admin.initializeApp();
const db = admin.firestore();
// 🧠 In-memory cache
let stripeCache = null;
// ⏱ Cache helper (Firestore + in-memory)
async function getStripeDataCached() {
    const CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
    const now = Date.now();
    // 1️⃣ Use in-memory cache if still valid
    if (stripeCache && now - stripeCache.timestamp < CACHE_TTL_MS) {
        console.log("⚡ Using in-memory Stripe cache");
        return stripeCache.data;
    }
    // 2️⃣ Check Firestore cache
    const cacheDoc = db.collection("cache").doc("stripe_prices");
    const cacheSnap = await cacheDoc.get();
    if (cacheSnap.exists) {
        const cacheData = cacheSnap.data();
        if (now - cacheData.timestamp < CACHE_TTL_MS) {
            console.log("📦 Using Firestore Stripe cache");
            stripeCache = { data: cacheData.data, timestamp: cacheData.timestamp };
            return cacheData.data;
        }
    }
    // 3️⃣ Refresh from Stripe
    console.log("🔄 Refreshing Stripe data from API...");
    const stripe = new stripe_1.default(process.env.STRIPE_SECRET_KEY, {
        apiVersion: "2025-10-29.clover",
    });
    const prices = await stripe.prices.list({
        active: true,
        expand: ["data.product"],
        limit: 100,
    });
    // 4️⃣ Update caches
    stripeCache = { data: prices.data, timestamp: now };
    await cacheDoc.set({ data: prices.data, timestamp: now });
    return prices.data;
}
// =========================
// 🚀 MAIN FUNCTION
// =========================
exports.getMembershipTiers = functions.onRequest(async (req, res) => {
    var _a;
    try {
        const country = ((_a = req.query.country) === null || _a === void 0 ? void 0 : _a.toLowerCase()) || "default";
        // 1️⃣ Fetch Firestore data
        const [tierSnap, priceSnap] = await Promise.all([
            db.collection("membership_tier").get(),
            db.collection("membership_price").get(),
        ]);
        const tiers = tierSnap.docs.map((d) => (Object.assign(Object.assign({}, d.data()), { code: d.id })));
        const prices = priceSnap.docs.map((d) => (Object.assign({ id: d.id }, d.data())));
        // 2️⃣ Fetch cached Stripe data
        const stripePrices = await getStripeDataCached();
        const stripeData = stripePrices.map((price) => ({
            priceId: price.id,
            productId: price.product.id,
            productName: price.product.name,
            productDescription: price.product.description,
            amount: price.unit_amount,
            currency: price.currency,
            active: price.active,
        }));
        // 3️⃣ Combine tiers + pricing + Stripe info
        const result = tiers.map((tier) => {
            var _a;
            const tierProductId = ((_a = tier.productId) !== null && _a !== void 0 ? _a : "").trim();
            // Filter prices for this tier and optional country
            console.log("Filter by country:" + country);
            const tierPrices = prices.filter((p) => p.tier === tier.code && (!country || p.country.toLowerCase() === country));
            const enrichedPrices = tierPrices.map((p) => {
                var _a, _b, _c, _d;
                const stripeInfo = stripeData.find((s) => s.priceId === p.priceId && s.productId === tierProductId);
                return Object.assign(Object.assign({}, p), { amount: (_a = stripeInfo === null || stripeInfo === void 0 ? void 0 : stripeInfo.amount) !== null && _a !== void 0 ? _a : null, currency: (_b = stripeInfo === null || stripeInfo === void 0 ? void 0 : stripeInfo.currency) !== null && _b !== void 0 ? _b : null, productName: (_c = stripeInfo === null || stripeInfo === void 0 ? void 0 : stripeInfo.productName) !== null && _c !== void 0 ? _c : null, productDescription: (_d = stripeInfo === null || stripeInfo === void 0 ? void 0 : stripeInfo.productDescription) !== null && _d !== void 0 ? _d : null });
            });
            return {
                code: tier.code,
                productId: tier.productId,
                prices: enrichedPrices,
            };
        });
        res.status(200).json(result);
    }
    catch (error) {
        console.error("❌ Error fetching membership tiers:", error);
        res.status(500).send(error.message);
    }
});
//# sourceMappingURL=getMembershipTiers.js.map