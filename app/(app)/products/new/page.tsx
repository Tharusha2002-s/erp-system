import { Suspense } from "react";
import type { Metadata } from "next";
import { DetailSkeleton, PageHeading, PageIntro } from "@/components/page-parts";
import { ProductForm } from "@/components/products/product-form";
import { Card, CardContent } from "@/components/ui/card";
import { createProduct } from "@/lib/master-data/product-actions";
import { getProductFormOptions } from "@/lib/master-data/products";

export const metadata: Metadata = { title: "New product" };

export default function NewProductPage() {
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <PageIntro back={{ href: "/products", label: "All products" }} />
      <PageHeading>New product</PageHeading>
      <Suspense fallback={<DetailSkeleton />}>
        <NewProductForm />
      </Suspense>
    </div>
  );
}

async function NewProductForm() {
  const options = await getProductFormOptions();
  const pieces = options.units.find((unit) => unit.symbol === "pcs") ?? options.units[0];
  return (
    <Card>
      <CardContent>
        <ProductForm
          action={createProduct}
          options={options}
          submitLabel="Create product"
          cancelHref="/products"
          initial={{
            nameEn: "",
            nameSi: "",
            sku: "",
            description: "",
            categoryId: "",
            unitId: pieces?.id ?? "",
            minimumStock: "0",
            isActive: true,
            imageUrl: null,
          }}
        />
      </CardContent>
    </Card>
  );
}
