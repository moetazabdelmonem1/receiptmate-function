import * as functions from "firebase-functions";
import * as admin from "firebase-admin";
import Stripe from "stripe";
import { MembershipStatus } from "./models/Membership";

if (!admin.apps.length) admin.initializeApp();
const db = admin.firestore();

export const createCheckoutSession = functions.https.onCall(async (e, context) => {
  try {
    const { userId, tier, country, days } = e.data;
    const now = new Date();

    if (!userId || !tier || !country || !days) {
      throw new functions.https.HttpsError(
        "invalid-argument",
        "Missing required fields: userId, tier, country, days"
      );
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
    const productId = tierData?.productId;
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
      throw new functions.https.HttpsError(
        "not-found",
        `No price found for tier=${tier}, country=${country}, days=${days}`
      );
    }

    const priceData = priceSnap.docs[0].data();
    const priceId = priceData.priceId as string;
    if (!priceId) {
      throw new functions.https.HttpsError("invalid-argument", "Price missing for given tier/country/days");
    }

    // --- Cancel any existing INITIATED memberships
    const membershipRef = db.collection("membership");
    const existing = await membershipRef
      .where("userId", "==", userId)
      .where("status", "==", MembershipStatus.INITIATED)
      .get();

    const batch = db.batch();
    existing.forEach((doc) => {
      batch.update(doc.ref, {
        status: MembershipStatus.CANCELLED,
        updatedAt: now,
      });
    });
    if (!existing.empty) await batch.commit();

    // --- Create new INITIATED membership
    const newMembership = {
      userId,
      tier,
      country,
      days,
      status: MembershipStatus.INITIATED,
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
    const hostingBaseUrl = process.env.HOSTING_BASE_URL!;
    const successUrl = `${hostingBaseUrl}/membership/success.html?result=success&membershipId=${membershipId}&session_id={CHECKOUT_SESSION_ID}`;
    const cancelUrl = `${hostingBaseUrl}/membership/cancel.html?result=cancel&membershipId=${membershipId}`;

    // --- Create Stripe Checkout Session
    const stripeSecretKey = process.env.STRIPE_SECRET_KEY!;
    const stripe = new Stripe(stripeSecretKey, { apiVersion: "2025-10-29.clover" });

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
  } catch (error: any) {
    console.error("createCheckoutSession error:", error);
    throw new functions.https.HttpsError("internal", error.message || "Internal server error");
  }
});



export const handleStripeWebhook = functions.https.onRequest(async (req, res): Promise<void> => {
  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, { apiVersion: "2025-10-29.clover" });
  const endpointSecret = process.env.STRIPE_WEBHOOK_SECRET!;
  const sig = req.headers["stripe-signature"] as string | undefined;

  let event: Stripe.Event;

  try {
    if (!sig) throw new Error("Missing Stripe signature");
    event = stripe.webhooks.constructEvent(req.rawBody, sig, endpointSecret);
  } catch (err: any) {
    console.error("⚠️ Webhook signature verification failed.", err.message);
    res.status(400).send(`Webhook Error: ${err.message}`);
    return;
  }

  switch (event.type) {
    case "checkout.session.completed": {
      const session = event.data.object as Stripe.Checkout.Session & { metadata: { membershipId?: string } };
      const membershipId = session.metadata?.membershipId;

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
      const days = membershipData?.days ?? 0;
      const startDate = new Date();
      const endDate = days > 0 ? new Date(startDate.getTime() + days * 24 * 60 * 60 * 1000) : null;

      await membershipRef.update({
        status: MembershipStatus.ACTIVE,
        startDate,
        endDate,
        updatedAt: new Date(),
      });

      console.log(`✅ Membership ${membershipId} activated: start=${startDate}, end=${endDate}`);
      break;
    }

    case "checkout.session.expired": {
      const expiredSession = event.data.object as Stripe.Checkout.Session & { metadata: { membershipId?: string } };
      const expiredMembershipId = expiredSession.metadata?.membershipId;
      if (expiredMembershipId) {
        const membershipRef = db.collection("membership").doc(expiredMembershipId);
        await membershipRef.update({
          status: MembershipStatus.CANCELLED,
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
