import * as functions from "firebase-functions";
import * as admin from "firebase-admin";
import Stripe from "stripe";
import { MembershipTier, MembershipTierCode, MembershipPrice } from "./models/MembershipTier";

if (!admin.apps.length) admin.initializeApp();
const db = admin.firestore();

// 🧠 In-memory cache
let stripeCache: { data: Stripe.Price[]; timestamp: number } | null = null;

// ⏱ Cache helper (Firestore + in-memory)
async function getStripeDataCached(): Promise<Stripe.Price[]> {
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
    const cacheData = cacheSnap.data()!;
    if (now - cacheData.timestamp < CACHE_TTL_MS) {
      console.log("📦 Using Firestore Stripe cache");
      stripeCache = { data: cacheData.data, timestamp: cacheData.timestamp };
      return cacheData.data;
    }
  }

  // 3️⃣ Refresh from Stripe
  console.log("🔄 Refreshing Stripe data from API...");
  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, {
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
export const getMembershipTiers = functions.https.onCall(
  async (e, context) => {
    try {
      const country = (e.data?.country as string)?.toLowerCase() || "ca";

      const [tierSnap, priceSnap] = await Promise.all([
        db.collection("membership_tier").get(),
        db.collection("membership_price").get(),
      ]);

      // ✅ Convert all tier docs to plain objects
      const tiers: MembershipTier[] = tierSnap.docs.map((d) => {
        const data = d.data() as MembershipTier;
        return {
          code: d.id as MembershipTierCode,
          productId: data.productId ?? "", // ensure always a string
        };
      });

      // ✅ Convert all price docs to plain objects
      const prices: MembershipPrice[] = priceSnap.docs.map((d) => {
        const data = d.data() as MembershipPrice;
        return {
          id: d.id,
          tier: data.tier,
          country: data.country?.toLowerCase() ?? "",
          days: data.days ?? 0,
          priceId: data.priceId ?? "",
          amount: data.amount ?? null,
          currency: data.currency ?? null,
          productName: data.productName ?? null,
          productDescription: data.productDescription ?? null,
        };
      });

      // Fetch cached Stripe data
      const stripePrices = await getStripeDataCached();
      const stripeData = stripePrices.map((price) => ({
        priceId: price.id,
        productId: (price.product as Stripe.Product).id,
        productName: (price.product as Stripe.Product).name,
        productDescription: (price.product as Stripe.Product).description,
        amount: price.unit_amount,
        currency: price.currency,
        active: price.active,
      }));

      // ✅ Merge tiers + price + Stripe
      const result = tiers.map((tier) => {
        const tierProductId = (tier.productId ?? "").trim();

        const tierPrices = prices.filter(
          (p) =>
            p.tier === tier.code &&
            (!country || p.country.toLowerCase() === country)
        );

        const enrichedPrices = tierPrices.map((p) => {
          const stripeInfo = stripeData.find(
            (s) => s.priceId === p.priceId && s.productId === tierProductId
          );

          return {
            ...p,
            amount: stripeInfo?.amount ?? null,
            currency: stripeInfo?.currency ?? null,
            productName: stripeInfo?.productName ?? null,
            productDescription: stripeInfo?.productDescription ?? null,
          };
        });

        return {
          code: tier.code,
          productId: tier.productId,
          prices: enrichedPrices,
        };
      });

      // ✅ Always return plain JSON (no Maps, no Firestore objects)
      return JSON.parse(JSON.stringify(result));
    } catch (error: any) {
      console.error("❌ Error fetching membership tiers:", error);
      throw new functions.https.HttpsError(
        "internal",
        error.message || "Internal server error"
      );
    }
  }
);
