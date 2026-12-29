// Location and industry choices for leads and clients.
export const KERALA_DISTRICTS = [
  "Thiruvananthapuram", "Kollam", "Pathanamthitta", "Alappuzha", "Kottayam", "Idukki", "Ernakulam",
  "Thrissur", "Palakkad", "Malappuram", "Kozhikode", "Wayanad", "Kannur", "Kasaragod",
];
export const INDUSTRIES = [
  "Retail", "Wholesale / distribution", "Manufacturing", "Construction / real estate", "Hospitality / hotels", "Restaurants / food",
  "Healthcare / clinics", "Education", "IT / software", "Automobile", "Furniture / interiors", "Textiles / garments",
  "Jewellery", "Travel / tourism", "Finance / insurance", "Agriculture", "Logistics", "Professional services", "Government", "Other",
];

// Same last-10-digits rule as the database.
export function phoneKey(p: string | null | undefined) {
  const d = (p ?? "").replace(/\D/g, "");
  return d.length >= 10 ? d.slice(-10) : "";
}
