import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DetailSkeleton, PageHeading, PageIntro } from "@/components/page-parts";
import { ProductForm } from "@/components/products/product-form";
import { Card, CardContent } from "@/components/ui/card";
import { updateProduct } from "@/lib/master-data/product-actions";
import { getProduct, getProductFormOptions } from "@/lib/master-data/products";
import { isUuid } from "@/lib/master-data/validation";

export const metadata: Metadata = { title: "Edit product" };

export default function EditProductPage({ params }: PageProps<"/products/[id]/edit">) {
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <Suspense fallback={<DetailSkeleton />}>
        <EditProductForm params={params} />
      </Suspense>
    </div>
  );
}

async function EditProductForm({ params }: { params: PageProps<"/products/[id]/edit">["params"] }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const product = await getProduct(id);
  if (!product) notFound();
  const options = await getProductFormOptions(product.category?.id);

  return (
    <>
      <PageIntro back={{ href: `/products/${id}`, label: product.nameEn }} />
      <PageHeading>Edit product</PageHeading>
      <Card>
        <CardContent>
          <ProductForm
            action={updateProduct.bind(null, id)}
            options={options}
            submitLabel="Save changes"
            cancelHref={`/products/${id}`}
            unitLocked={product.inUse}
            initial={{
              nameEn: product.nameEn,
              nameSi: product.nameSi ?? "",
              sku: product.sku ?? "",
              description: product.description ?? "",
              categoryId: product.category?.id ?? "",
              unitId: product.unit.id,
              minimumStock: product.minimumStock,
              isActive: product.isActive,
              imageUrl: product.image?.url ?? null,
            }}
          />
        </CardContent>
      </Card>
    </>
  );
}
