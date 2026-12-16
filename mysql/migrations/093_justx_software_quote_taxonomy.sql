-- Clear stock solar Category/For for JustX GSTIN 29AAXFJ3720F1Z1 so the app can
-- seed the software-services catalog (Website…Other + Sale…Other For lists).
-- Domain, Hosting, Email Solutions, Server Setup, Networking, Social Media, and
-- Digital Marketing stay independent categories. Skips rows that already have Website.

UPDATE business_profiles
SET quote_taxonomy = NULL
WHERE UPPER(TRIM(gstin)) = '29AAXFJ3720F1Z1'
  AND (
    quote_taxonomy IS NULL
    OR JSON_SEARCH(quote_taxonomy, 'one', 'website', NULL, '$.categories[*].key') IS NULL
  );
