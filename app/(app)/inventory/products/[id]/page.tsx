import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, Boxes, Coins, Layers, Package, SlidersHorizontal, TriangleAlert } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { MovementTable, Qty, StatTile } from "@/components/inventory/parts";
import { ReorderLevelDialog } from "@/components/inventory/reorder-level-dialog";
import { DetailHeader, DetailSkeleton } from "@/components/page-parts";
import { ActiveBadge, BatchStateBadge, StockStatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getBusinessContext } from "@/lib/business-context";
import { formatCount, formatDateTime, formatMoney, formatUnitPrice } from "@/lib/format";
import { getProductInventory, getRecentMovements } from "@/lib/inventory/queries";
import { stockStatusOf } from "@/lib/inventory/rules";
import { isUuid } from "@/lib/master-data/validation";

export const metadata: Metadata = { title: "Product stock" };

export default function ProductInventoryPage({ params }: PageProps<"/inventory/products/[id]">) {
  return (
    <Suspense fallback={<DetailSkeleton />}>
      <ProductInventoryDetail params={params} />
    </Suspense>
  );
}

async function ProductInventoryDetail({ params }: { params: PageProps<"/inventory/products/[id]">["params"] }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const [product, movements, { currency, timezone }] = await Promise.all([getProductInventory(id), getRecentMovements({ product: id }, 10), getBusinessContext()]);
  if (!product) notFound();
  const status = stockStatusOf(product.available, product.reorderLevel);
  const unit = product.unit.symbol;
  const received = product.batches.filter((b) => b.state === "IN_STOCK" || b.state === "DEPLETED");
  const pending = product.batches.filter((b) => b.state === "PENDING");

  return (
    <div className="flex flex-col gap-6">
      <DetailHeader
        back={{ href: "/inventory", label: "Inventory" }}
        title={product.nameEn}
        badge={
          <span className="flex flex-wrap gap-1.5">
            <StockStatusBadge status={status} />
            {!product.isActive && <ActiveBadge active={false} />}
          </span>
        }
        subtitle={
          <p className="text-sm text-muted-foreground">
            {product.nameSi && <span lang="si">{product.nameSi} · </span>}
            {[product.sku, product.category, product.unit.name].filter(Boolean).join(" · ")} ·{" "}
            <Link href={`/products/${product.id}`} className="hover:underline">
              Product details
            </Link>
          </p>
        }
        actions={
          <div className="flex flex-wrap gap-2">
            <ReorderLevelDialog productId={product.id} productName={product.nameEn} current={product.reorderLevel} unit={unit} allowsDecimal={product.unit.allowsDecimal} />
            {received.length > 0 && (
              <Button asChild className="h-9 px-3">
                <Link href={`/inventory/adjustments/new?product=${product.id}`}>
                  <SlidersHorizontal aria-hidden />
                  Adjust stock
                </Link>
              </Button>
            )}
          </div>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile testId="product-available" label="Available" value={<Qty value={product.available} unit={unit} />} detail="Sum of remaining quantity in received batches" icon={Boxes} />
        <StatTile testId="product-value" label="Stock value" value={formatMoney(product.value, currency)} detail="At each batch's buying price" icon={Coins} />
        <StatTile
          testId="product-batches"
          label="Batches in stock"
          value={formatCount(product.batchesInStock)}
          detail={pending.length > 0 ? `${pending.length} more awaiting receipt` : "Each purchase line is its own batch"}
          icon={Layers}
        />
        <StatTile
          testId="product-reorder"
          label="Reorder level"
          value={Number(product.reorderLevel) > 0 ? <Qty value={product.reorderLevel} unit={unit} /> : "Not set"}
          detail={Number(product.reorderLevel) > 0 ? "Low stock at or below this level" : "Alerts only when out of stock"}
          icon={TriangleAlert}
        />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Batches</h2>
          </CardTitle>
          <CardDescription>Each batch keeps its own buying price, supplier and purchase. Batches are never merged.</CardDescription>
          {product.batches.length > 0 && (
            <CardAction>
              <Link href={`/inventory/batches?product=${product.id}`} className="inline-flex items-center gap-1 text-sm font-medium hover:underline">
                Batch list
                <ArrowRight className="size-4" aria-hidden />
              </Link>
            </CardAction>
          )}
        </CardHeader>
        <CardContent className="px-0">
          {product.batches.length === 0 ? (
            <EmptyState icon={Package} title="No batches yet" description="A batch is created for each purchase line when an order is placed, and filled when goods are received." compact />
          ) : (
            <div className="overflow-x-auto">
              <Table data-testid="product-batches-table">
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-4">Batch</TableHead>
                    <TableHead>Supplier · purchase</TableHead>
                    <TableHead>Received</TableHead>
                    <TableHead className="text-right">Accepted</TableHead>
                    <TableHead className="text-right">Remaining</TableHead>
                    <TableHead className="text-right">Buying price</TableHead>
                    <TableHead className="text-right">Shop retail price</TableHead>
                    <TableHead className="text-right">Value</TableHead>
                    <TableHead className="pr-4">Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {product.batches.map((b) => (
                    <TableRow key={b.id} data-testid="product-batch-row">
                      <TableCell className="pl-4">
                        <Link href={`/inventory/batches/${b.id}`} className="font-mono text-sm font-medium hover:underline">
                          {b.number}
                        </Link>
                      </TableCell>
                      <TableCell>
                        <span className="block">{b.supplier.name}</span>
                        <Link href={`/purchases/${b.purchase.id}`} className="text-xs text-muted-foreground hover:underline">
                          {b.purchase.number}
                        </Link>
                      </TableCell>
                      <TableCell className="whitespace-nowrap">{b.receivedAt ? formatDateTime(b.receivedAt, timezone) : <span className="text-muted-foreground">Not yet</span>}</TableCell>
                      <TableCell className="text-right">
                        <Qty value={b.initial} />
                        {b.state === "PENDING" && (
                          <span className="block text-xs text-muted-foreground">
                            of <Qty value={b.ordered} /> ordered
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="text-right font-medium">
                        <Qty value={b.remaining} unit={unit} />
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{formatUnitPrice(b.unitCost)}</TableCell>
                      <TableCell className="text-right tabular-nums text-muted-foreground">{b.retailPrice ? formatUnitPrice(b.retailPrice) : "—"}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatMoney(b.value, currency)}</TableCell>
                      <TableCell className="pr-4">
                        <BatchStateBadge state={b.state} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Recent movements</h2>
          </CardTitle>
          <CardDescription>The latest stock changes for this product, across all its batches.</CardDescription>
          {movements.length > 0 && (
            <CardAction>
              <Link href={`/inventory/movements?product=${product.id}`} className="inline-flex items-center gap-1 text-sm font-medium hover:underline">
                Full history
                <ArrowRight className="size-4" aria-hidden />
              </Link>
            </CardAction>
          )}
        </CardHeader>
        <CardContent className="px-0">
          <MovementTable rows={movements} timezone={timezone} show={{ product: false, batch: true }} />
        </CardContent>
      </Card>
    </div>
  );
}
