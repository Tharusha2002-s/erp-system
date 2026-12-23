import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DetailHeader, DetailList, DetailSkeleton } from "@/components/page-parts";
import { ProductRecordActions } from "@/components/products/product-record-actions";
import { ProductImage } from "@/components/products/product-image";
import { ActiveBadge, StockLevelBadge } from "@/components/status-badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatBytes, formatDateTime, formatQuantity } from "@/lib/format";
import { isUuid } from "@/lib/master-data/validation";
import { getProduct } from "@/lib/master-data/products";

export const metadata: Metadata = { title: "Product" };

export default function ProductPage({ params }: PageProps<"/products/[id]">) {
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      <Suspense fallback={<DetailSkeleton />}>
        <ProductDetail params={params} />
      </Suspense>
    </div>
  );
}

async function ProductDetail({ params }: { params: PageProps<"/products/[id]">["params"] }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const product = await getProduct(id);
  if (!product) notFound();

  const available = Number(product.available);
  const low = available <= Number(product.minimumStock);
  const usage = product.usage;

  return (
    <>
      <DetailHeader
        back={{ href: "/products", label: "All products" }}
        title={product.nameEn}
        badge={<ActiveBadge active={product.isActive} />}
        subtitle={
          product.nameSi && (
            <p className="text-lg text-muted-foreground" lang="si" data-testid="product-name-si">
              {product.nameSi}
            </p>
          )
        }
        actions={<ProductRecordActions id={product.id} name={product.nameEn} isActive={product.isActive} inUse={product.inUse} />}
      />

      <div className="grid items-start gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>
              <h3>Details</h3>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <DetailList
              items={[
                { label: "English name", value: product.nameEn },
                { label: "Sinhala name (shown on invoices)", value: product.nameSi ? <span lang="si">{product.nameSi}</span> : "Not set: invoices use the English name" },
                { label: "Product code / SKU", value: product.sku ? <span className="font-mono">{product.sku}</span> : null },
                { label: "Category", value: product.category ? `${product.category.name}${product.category.isActive ? "" : " (inactive)"}` : null },
                { label: "Unit of measurement", value: `${product.unit.name} (${product.unit.symbol})` },
                { label: "Minimum stock", value: `${formatQuantity(product.minimumStock)} ${product.unit.symbol}` },
                { label: "Description", value: product.description, wide: true },
                { label: "Created", value: formatDateTime(product.createdAt) },
                { label: "Last updated", value: formatDateTime(product.updatedAt) },
              ]}
            />
          </CardContent>
        </Card>

        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle>
                <h3>Photo</h3>
              </CardTitle>
              {product.image && (
                <CardDescription>
                  {product.image.width}×{product.image.height} {product.image.format?.toUpperCase()}
                  {product.image.bytes ? ` · ${formatBytes(product.image.bytes)}` : ""}
                </CardDescription>
              )}
            </CardHeader>
            <CardContent>
              <div data-testid="product-photo">
                <ProductImage url={product.image?.url ?? null} alt={product.nameEn} size={320} crop="fit" className="aspect-square h-auto w-full" />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>
                <h3>Stock</h3>
              </CardTitle>
              <CardDescription>Remaining quantity across active batches</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-2xl font-semibold" data-testid="product-available">
                  {formatQuantity(product.available)} {product.unit.symbol}
                </span>
                {product.isActive && low && <StockLevelBadge outOfStock={available <= 0} />}
              </div>
              <p className="text-sm text-muted-foreground">
                {product.activeBatches} batch{product.activeBatches === 1 ? "" : "es"} with stock · minimum {formatQuantity(product.minimumStock)}{" "}
                {product.unit.symbol}
              </p>
              <Link href={`/inventory/products/${product.id}`} className="w-fit text-sm font-medium hover:underline">
                Batches and stock movements →
              </Link>
              <Link href={`/invoices?product=${product.id}`} className="w-fit text-sm font-medium hover:underline">
                Delivery and invoice history →
              </Link>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>
                <h3>Usage</h3>
              </CardTitle>
              <CardDescription>Records that keep this product&apos;s history</CardDescription>
            </CardHeader>
            <CardContent>
              <DetailList
                items={[
                  { label: "Purchase lines", value: String(usage.purchaseLines) },
                  { label: "Stock batches", value: String(usage.batches) },
                  { label: "GRN lines", value: String(usage.grnLines) },
                  { label: "Delivery lines", value: String(usage.deliveryLines) },
                ]}
              />
              <p className="mt-4 text-xs text-muted-foreground">
                Past invoices keep the product names recorded at the time, so editing names here never changes them.
              </p>
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}
