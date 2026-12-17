/**
 * GSTIN-scoped Quotation Category / For presets.
 * JustX software services (29AAXFJ3720F1Z1): Domain, Hosting, Email, Server Setup,
 * Networking, Social Media, and Digital Marketing stay as independent categories.
 */

export const JUSTX_SOFTWARE_GSTIN = "29AAXFJ3720F1Z1";

export function isJustxSoftwareGstin(gstin: string | null | undefined): boolean {
  return String(gstin ?? "")
    .trim()
    .toUpperCase() === JUSTX_SOFTWARE_GSTIN;
}

/** Category seeds (key slug, display label, quote-number code). */
export const JUSTX_SOFTWARE_CATEGORIES: ReadonlyArray<{ key: string; label: string; code: string }> = [
  { key: "website", label: "Website", code: "WEB" },
  { key: "ecommerce", label: "E-Commerce", code: "ECO" },
  { key: "business_tools", label: "Business Tools", code: "BTLS" },
  { key: "erp_business_suite", label: "ERP & Business Suite", code: "ERP" },
  { key: "crm_sales", label: "Customer Relationship Management & Sales", code: "CRM" },
  { key: "hr_payroll", label: "Human Resources & Payroll", code: "HRP" },
  { key: "ims_inventory", label: "Inventory Management System – Inventory", code: "IMS" },
  { key: "pms_projects", label: "Project Management System – Projects", code: "PMS" },
  { key: "billing_accounts", label: "Billing & Accounts", code: "BILL" },
  { key: "procurement", label: "Procurement", code: "PROC" },
  { key: "service_management", label: "Service Management", code: "SMGT" },
  { key: "business_templates", label: "Business Templates", code: "TMPL" },
  { key: "digital_products", label: "Digital Products", code: "DIGI" },
  { key: "web_mobile_apps", label: "Web & Mobile Apps", code: "APPS" },
  { key: "email_solutions", label: "Email Solutions", code: "EMAIL" },
  { key: "system_integration", label: "System Integration", code: "SINT" },
  { key: "domain", label: "Domain", code: "DOM" },
  { key: "hosting", label: "Hosting", code: "HOST" },
  { key: "server_setup", label: "Server Setup", code: "SSRV" },
  { key: "networking", label: "Networking", code: "NET" },
  { key: "cloud_it", label: "Cloud & IT", code: "CLOUD" },
  { key: "ai_automation", label: "AI & Automation", code: "AI" },
  { key: "data_analytics", label: "Data & Analytics", code: "DATA" },
  { key: "branding", label: "Branding", code: "BRND" },
  { key: "graphic_design", label: "Graphic Design", code: "GFX" },
  { key: "digital_marketing", label: "Digital Marketing", code: "DMKT" },
  { key: "social_media", label: "Social Media", code: "SOCL" },
  { key: "seo", label: "SEO", code: "SEO" },
  { key: "photography", label: "Photography", code: "PHOTO" },
  { key: "video_production", label: "Video Production", code: "VIDEO" },
  { key: "animation_cgi", label: "Animation & CGI", code: "ANIM" },
  { key: "consulting", label: "Consulting", code: "CONS" },
  { key: "general_services", label: "General Services", code: "GSVC" },
  { key: "other", label: "Other", code: "OTH" },
];

/** Quotation For seeds (independent of category; all linked under every category). */
export const JUSTX_SOFTWARE_ENGAGEMENTS: ReadonlyArray<{ key: string; label: string; code: string }> = [
  { key: "sale", label: "Sale", code: "SEL" },
  { key: "subscription", label: "Subscription", code: "SUB" },
  { key: "licensing", label: "Licensing", code: "LIC" },
  { key: "design", label: "Design", code: "DES" },
  { key: "development", label: "Development", code: "DEV" },
  { key: "implementation", label: "Implementation", code: "IMPL" },
  { key: "installation", label: "Installation", code: "INST" },
  { key: "setup", label: "Setup", code: "STP" },
  { key: "configuration", label: "Configuration", code: "CFG" },
  { key: "integration", label: "Integration", code: "INTG" },
  { key: "migration", label: "Migration", code: "MIG" },
  { key: "customisation", label: "Customisation", code: "CUST" },
  { key: "upgrade", label: "Upgrade", code: "UPG" },
  { key: "renewal", label: "Renewal", code: "REN" },
  { key: "amc", label: "AMC", code: "AMC" },
  { key: "maintenance", label: "Maintenance", code: "MNT" },
  { key: "support", label: "Support", code: "SUP" },
  { key: "consulting_for", label: "Consulting", code: "CNSL" },
  { key: "retainer", label: "Retainer", code: "RET" },
  { key: "gsr", label: "General Service", code: "GSR" },
  { key: "misc", label: "Other", code: "OTH" },
];
