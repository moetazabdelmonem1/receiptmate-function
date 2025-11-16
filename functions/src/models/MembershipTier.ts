
export interface MembershipTier {
  code: MembershipTierCode;
  productId: string;
  prices?: MembershipPrice[];
}

export enum MembershipTierCode {
  FREE = "free",
  STANDARD = "standard",
  PREMIUM = "premium"
}


export interface MembershipPrice {
  id?: string,
  tier: MembershipTierCode;
  country: string;
  days: number;
  priceId: string;
  amount?: number | null;
  currency?: string | null;
  productName?: string | null;
  productDescription?: string | null;
}
