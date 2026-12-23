import type { ContactSection } from "./contact-form";

export const SUPPLIER_SECTIONS: ContactSection[] = [
  {
    title: "Supplier",
    description: "Business details used on purchases and GRNs.",
    fields: [
      { name: "name", label: "Supplier name", required: true, maxLength: 200, wide: true, autoComplete: "organization" },
      { name: "registrationNo", label: "Business registration number", maxLength: 50, hint: "For example PV 12345." },
    ],
  },
  {
    title: "Contact",
    fields: [
      { name: "contactPerson", label: "Contact person", maxLength: 100, autoComplete: "name" },
      { name: "phone", label: "Phone", type: "tel", maxLength: 30, hint: "For example 077 123 4567.", autoComplete: "tel" },
      { name: "email", label: "Email", type: "email", maxLength: 254, autoComplete: "email" },
      { name: "address", label: "Address", type: "textarea", maxLength: 500, wide: true, autoComplete: "street-address" },
    ],
  },
  {
    title: "Notes",
    description: "Internal only.",
    fields: [{ name: "notes", label: "Notes", type: "textarea", maxLength: 2000, wide: true }],
  },
];

export const SHOP_SECTIONS: ContactSection[] = [
  {
    title: "Shop",
    description: "Printed on the shop's invoices and receipts.",
    fields: [
      { name: "name", label: "Shop name", required: true, maxLength: 200, wide: true, autoComplete: "organization" },
      { name: "address", label: "Address", type: "textarea", maxLength: 500, wide: true, autoComplete: "street-address" },
      { name: "city", label: "City / town", maxLength: 100, hint: "Used to filter and group shops.", autoComplete: "address-level2" },
    ],
  },
  {
    title: "Contact",
    fields: [
      { name: "ownerName", label: "Owner / contact person", maxLength: 100, autoComplete: "name" },
      { name: "phone", label: "Phone", type: "tel", maxLength: 30, hint: "For example 077 123 4567.", autoComplete: "tel" },
      { name: "email", label: "Email", type: "email", maxLength: 254, autoComplete: "email" },
    ],
  },
  {
    title: "Notes",
    description: "Internal only: never printed on invoices.",
    fields: [{ name: "notes", label: "Notes", type: "textarea", maxLength: 2000, wide: true }],
  },
];
