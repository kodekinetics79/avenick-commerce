# Avenick verified listing and backlink runbook

Backlinks are created on external sites, not inside the storefront. Do not buy
links, create fake locations, or publish profiles that Avenick cannot verify.
The storefront accepts only verified profile URLs and publishes them as
`Organization.sameAs` identity signals.

## Free, legitimate listings

| Channel | Cost | Owner action | Site configuration after verification |
| --- | --- | --- | --- |
| Google Business Profile | Free | Add or claim the real business and complete Google's ownership verification | `NEXT_PUBLIC_GOOGLE_BUSINESS_PROFILE_URL` |
| Bing Places | Free | Add or import the real listing and complete ownership verification | `NEXT_PUBLIC_BING_PLACES_PROFILE_URL` |
| LinkedIn company page | Free | Create or claim the official company page | `NEXT_PUBLIC_LINKEDIN_COMPANY_URL` |
| Google Merchant Center free listings | Free eligibility; no placement guarantee | Verify the domain and submit only products with truthful price, availability, identifiers, and images | No profile URL; connect the approved product feed in Merchant Center |

Official entry points:

- Google Business Profile: <https://business.google.com/add>
- Bing Places: <https://www.bingplaces.com/>
- Google Merchant Center: <https://merchants.google.com/>

## Information the owner must provide

- Registered company name and any public trading name
- Real service-area or business address that satisfies each platform's rules
- Public phone number and monitored email address
- Customer storefront canonical domain
- Business category, service regions, opening hours, and support details
- Square logo and representative product/business photographs Avenick owns
- A person authorized to complete phone, email, video, DNS, or postcard verification

Use the same name, address, phone, category, and canonical domain everywhere.
Do not add an unverified URL to production merely to make the structured data
look complete.

## Release check

1. Open each public profile while signed out and confirm it represents Avenick.
2. Add its exact HTTPS URL to the matching production environment variable.
3. Deploy the customer storefront.
4. Inspect the home page JSON-LD and confirm `Organization.sameAs` contains only
   the verified profiles.
5. Validate the page with Google's Rich Results Test and submit the sitemap in
   Google Search Console and Bing Webmaster Tools.
6. Record profile ownership, recovery email, verification date, and quarterly
   review owner in the password/asset register, not in this repository.
