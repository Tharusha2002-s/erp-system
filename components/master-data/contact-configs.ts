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

/**
 * Opening outstanding balance (T124), on the create forms only: what the shop
 * already owes, or what is already owed to the supplier, from before the ERP.
 * Changed later only through a reversal / void and a new entry, never by
 * editing the shop or supplier.
 */
export function openingBalanceSection(party: "shop" | "supplier"): ContactSection {
  return {
    title: "Opening balance",
    description:
      party === "shop"
        ? "Money this shop already owes you from before you started using the ERP. Leave it empty if nothing is owed."
        : "Money you already owe this supplier from before you started using the ERP. Leave it empty if nothing is owed.",
    fields: [
      {
        name: "openingBalance",
        label: party === "shop" ? "Opening outstanding balance (Rs.)" : "Opening outstanding payable (Rs.)",
        type: "money",
        maxLength: 20,
        placeholder: "0.00",
        hint: party === "shop" ? "Added to what the shop owes. Not a sale: no profit, stock or cash." : "Added to what you owe the supplier. Not a purchase: no stock, expense or cash.",
      },
      { name: "openingNote", label: "Opening balance note", maxLength: 500, hint: "For example: balance from the old credit book." },
    ],
  };
}
