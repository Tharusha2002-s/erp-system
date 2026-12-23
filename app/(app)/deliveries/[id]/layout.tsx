/** Groups a delivery's internal page and its printable invoice, so both refresh together. */
export default function DeliveryLayout({ children }: LayoutProps<"/deliveries/[id]">) {
  return children;
}
