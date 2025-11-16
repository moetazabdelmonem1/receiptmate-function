// models/country.ts
export interface Country {
  code: string;              // e.g., "CA", "US"
  languages: string[];       // e.g., ["en", "fr"]
  currency: string;          // e.g., "CAD"
  functionsBaseUrl: string;  // optional: backend functions URL for this country
  geminiLocations: string[]; // optional locations
  geminiModel: string;       // optional: model name
  storageBucket: string;     // Firebase storage bucket
}
